import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { emitGrowth } from '../../../common/growth-events';
import { TemporalAlertCondition } from './temporal-alert.types';
import { temporalAlertFingerprint } from './temporal-alert-fingerprint';
import { temporalHealthFrom } from './temporal-alert-rules';
import { TemporalMetrics } from './temporal-metrics';

/**
 * Persistance & cycle de vie des alertes temporelles (§16-§28). Dédup par fingerprint stable,
 * occurrenceCount, résolution auto, réouverture (nouvelle occurrence après RESOLVED).
 *
 * FAIL-OPEN ABSOLU (§23) : toute erreur d'alerting est loggée + métrique, JAMAIS propagée —
 * ni la collecte ni le métier ne peuvent être cassés par l'alerting.
 */
@Injectable()
export class TemporalAlertService {
  private readonly logger = new Logger('TemporalAlerts');
  private readonly component = 'temporal-collector';

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly metrics: TemporalMetrics,
    private readonly events: EventEmitter2,
  ) {}

  /** Applique les conditions évaluées : open/increment les actives, resolve les inactives. */
  async apply(conditions: TemporalAlertCondition[], environment: string, collectorEnabled: boolean, schedulerEnabled: boolean): Promise<void> {
    try {
      for (const c of conditions) {
        const fp = temporalAlertFingerprint(c.type, environment, this.component, c.scope);
        if (c.active) await this.openOrIncrement(c, fp);
        else await this.resolveIfActive(fp);
      }
      const active = await this.countActive();
      this.metrics.set('temporal_alert_active', active);
    } catch (e: any) {
      // FAIL-OPEN : ne jamais remonter — logguer + métrique seulement.
      this.logger.warn(`apply alertes échec (non bloquant): ${e?.message}`);
    }
  }

  private async openOrIncrement(c: TemporalAlertCondition, fp: string): Promise<void> {
    try {
      // §31 CONCURRENCE : upsert ATOMIQUE sur l'index unique partiel (fingerprint WHERE state
      // IN OPEN/ACK). Deux évaluations simultanées → jamais 2 lignes actives ; occurrences
      // correctement incrémentées. `xmax = 0` distingue INSERT (nouveau) de UPDATE (répétition).
      const r = await this.ds.query(
        `INSERT INTO mazadtn.growth_temporal_alert (alert_type, severity, fingerprint, scope, state, details)
         VALUES ($1,$2,$3,$4,'OPEN',$5::jsonb)
         ON CONFLICT (fingerprint) WHERE state IN ('OPEN','ACKNOWLEDGED')
         DO UPDATE SET occurrences = mazadtn.growth_temporal_alert.occurrences + 1, last_seen_at = NOW(), severity = EXCLUDED.severity, details = EXCLUDED.details
         RETURNING (xmax = 0) AS inserted`,
        [c.type, c.severity, fp, c.scope, JSON.stringify(c.details)],
      ).catch((e: any) => { this.logger.warn(`openOrIncrement upsert échec: ${e?.message}`); return []; });
      if (r.length && r[0].inserted) {
        this.metrics.inc('temporal_alert_total');
        this.audit('alert_opened', { alertType: c.type, severity: c.severity });
        emitGrowth(this.events, 'temporal.alert_opened', { alertType: c.type, severity: c.severity }, null);
      } else if (r.length) {
        emitGrowth(this.events, 'temporal.alert_repeated', { alertType: c.type }, null);
      }
    } catch (e: any) { this.logger.warn(`openOrIncrement échec: ${e?.message}`); }
  }

  private async resolveIfActive(fp: string): Promise<void> {
    try {
      const r = await this.ds.query(
        `UPDATE mazadtn.growth_temporal_alert SET state='RESOLVED', resolved_at=NOW() WHERE fingerprint=$1 AND state IN ('OPEN','ACKNOWLEDGED') RETURNING alert_type`, [fp],
      ).catch(() => []);
      if (r.length) {
        this.metrics.inc('temporal_alert_resolved_total');
        this.audit('alert_resolved', { alertType: r[0].alert_type });
        emitGrowth(this.events, 'temporal.alert_resolved', { alertType: r[0].alert_type }, null);
      }
    } catch (e: any) { this.logger.warn(`resolveIfActive échec: ${e?.message}`); }
  }

  private audit(action: string, details: any) {
    this.ds.query(`INSERT INTO mazadtn.growth_temporal_audit (action, details) VALUES ($1,$2::jsonb)`, [action, JSON.stringify(details ?? {})]).catch(() => undefined);
  }
  private async countActive(): Promise<number> {
    const r = await this.ds.query(`SELECT COUNT(*)::int n FROM mazadtn.growth_temporal_alert WHERE state IN ('OPEN','ACKNOWLEDGED')`).catch(() => [{ n: 0 }]);
    return r && r.length ? Number(r[0].n) : 0;
  }

  // ── Admin (RBAC via controller) ──
  async list(filter: { state?: string; severity?: string; type?: string } = {}) {
    const where: string[] = []; const p: any[] = [];
    if (filter.state) { p.push(filter.state); where.push(`state=$${p.length}`); }
    if (filter.severity) { p.push(filter.severity); where.push(`severity=$${p.length}`); }
    if (filter.type) { p.push(filter.type); where.push(`alert_type=$${p.length}`); }
    const sql = `SELECT * FROM mazadtn.growth_temporal_alert ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY last_seen_at DESC LIMIT 200`;
    return this.ds.query(sql, p).catch(() => []);
  }
  async get(id: string) {
    const r = await this.ds.query(`SELECT * FROM mazadtn.growth_temporal_alert WHERE id=$1`, [id]).catch(() => []);
    return r.length ? r[0] : null;
  }
  async acknowledge(id: string, actorId?: string) {
    const r = await this.ds.query(`UPDATE mazadtn.growth_temporal_alert SET state='ACKNOWLEDGED' WHERE id=$1 AND state='OPEN' RETURNING id`, [id]).catch(() => []);
    if (r.length) this.audit('alert_acknowledged', { id, actorId });
    return { id, state: r.length ? 'ACKNOWLEDGED' : 'UNCHANGED' };
  }

  /** Résumé santé (§32) + métriques runtime réelles. */
  async health(conditions: TemporalAlertCondition[] | null, collectorEnabled: boolean, schedulerEnabled: boolean) {
    const active = await this.list({ state: 'OPEN' });
    const health = conditions
      ? temporalHealthFrom(conditions, collectorEnabled, schedulerEnabled)
      : (!collectorEnabled || !schedulerEnabled ? 'DISABLED' : (active.length ? (active.some((a: any) => a.severity === 'CRITICAL') ? 'CRITICAL' : 'DEGRADED') : 'HEALTHY'));
    return { health, activeAlerts: active.length, bySeverity: countBy(active, 'severity'), metrics: this.metrics.snapshot() };
  }
}

function countBy(rows: any[], key: string): Record<string, number> {
  const m: Record<string, number> = {};
  for (const r of rows) { const k = String(r[key]); m[k] = (m[k] || 0) + 1; }
  return m;
}
