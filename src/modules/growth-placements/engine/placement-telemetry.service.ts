import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GrowthConfigService } from '../../growth-foundations/config/growth-config.service';

const EVENT_TYPES = new Set(['impression', 'click', 'scroll', 'visible', 'fallback', 'error']);

export interface TelemetryInput {
  placementKey: string;
  eventType: string;
  variant?: string | null;
  itemId?: string | null;
  position?: number | null;
  dwellMs?: number | null;
  latencyMs?: number | null;
}

/**
 * PlacementTelemetryService — journalise impression/clic/scroll/visibilité/CTR/latence/
 * fallback du placement homepage (Phase 5). Gaté (placements enabled) : si OFF, ignore
 * silencieusement (aucune écriture). Sanitizé (types en liste blanche, UUID validés). Ne
 * lève jamais. En prod (canary 0 %) le placement est disabled → aucune télémétrie émise.
 */
@Injectable()
export class PlacementTelemetryService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
  ) {}

  private isUuid(v?: string | null): boolean {
    return !!v && /^[0-9a-f-]{36}$/i.test(String(v));
  }

  async record(subjectKey: string | null, input: TelemetryInput): Promise<{ recorded: boolean }> {
    if (!(await this.config.isEnabled()) || !(await this.config.isPlacementsEnabled())) return { recorded: false };
    const type = String(input?.eventType || '').toLowerCase();
    if (!EVENT_TYPES.has(type) || !input?.placementKey) return { recorded: false };
    try {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_placement_telemetry
           (placement_key, subject_key, event_type, variant, item_id, position, dwell_ms, latency_ms)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          String(input.placementKey).slice(0, 60), subjectKey ?? null, type,
          input.variant ? String(input.variant).slice(0, 40) : null,
          this.isUuid(input.itemId) ? input.itemId : null,
          Number.isFinite(input.position) ? Number(input.position) : null,
          Number.isFinite(input.dwellMs) ? Number(input.dwellMs) : null,
          Number.isFinite(input.latencyMs) ? Number(input.latencyMs) : null,
        ]);
      return { recorded: true };
    } catch {
      return { recorded: false };
    }
  }

  /** Synthèse pour le dashboard (coverage / CTR / latence / fallback). */
  async summary(placementKey = 'homepage.recommended'): Promise<Record<string, any>> {
    const q = async (sql: string, params: any[] = []) => {
      try { return (await this.ds.query(sql, params)) ?? []; } catch { return []; }
    };
    const rows = await q(
      `SELECT
         COUNT(*) FILTER (WHERE event_type='impression') AS impressions,
         COUNT(*) FILTER (WHERE event_type='click') AS clicks,
         COUNT(*) FILTER (WHERE event_type='fallback') AS fallback,
         COUNT(DISTINCT subject_key) AS users,
         ROUND(AVG(latency_ms) FILTER (WHERE latency_ms IS NOT NULL)) AS avg_latency,
         ROUND(AVG(dwell_ms) FILTER (WHERE dwell_ms IS NOT NULL)) AS avg_dwell
       FROM mazadtn.growth_placement_telemetry WHERE placement_key=$1`, [placementKey]);
    const r = rows?.[0] ?? {};
    const num = (v: any) => Number(v ?? 0);
    const impressions = num(r.impressions);
    const clicks = num(r.clicks);
    const byType = await q(
      `SELECT event_type, COUNT(*) AS n FROM mazadtn.growth_placement_telemetry WHERE placement_key=$1 GROUP BY event_type ORDER BY n DESC`, [placementKey]);
    return {
      placementKey, impressions, clicks, fallback: num(r.fallback), users: num(r.users),
      ctr: impressions ? +(clicks / impressions).toFixed(4) : 0,
      avgLatencyMs: num(r.avg_latency), avgDwellMs: num(r.avg_dwell), byType,
    };
  }

  recent(placementKey = 'homepage.recommended', limit = 50) {
    return this.ds.query(
      `SELECT event_type, variant, item_id, position, dwell_ms, latency_ms, created_at
       FROM mazadtn.growth_placement_telemetry WHERE placement_key=$1 ORDER BY created_at DESC LIMIT $2`,
      [placementKey, Math.min(limit, 200)]).catch(() => []);
  }
}
