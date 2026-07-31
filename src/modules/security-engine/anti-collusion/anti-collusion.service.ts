import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { collusionDedupeKey, decideCollusion } from './anti-collusion.logic';

/**
 * SPRINT 8 — Moteur Anti-Collusion V1 (MONITOR ONLY).
 *
 * - Gated `security.collusion.enabled` (OFF par défaut → moteur INERTE).
 * - Détection ASYNCHRONE/BATCH (cron) — JAMAIS sur le chemin critique d'enchère.
 * - Produit UNIQUEMENT des `fraud_alerts` (status OPEN, review_required) +
 *   `security_events` (decision REVIEW_REQUIRED) + audit append-only.
 * - JAMAIS de blocage / suspension / annulation / accusation / FRAUD_CONFIRMED.
 * - Fail-open total (chaque détection en try/catch → [] ; n'impacte jamais le métier).
 */
interface CollusionCandidate {
  ruleKeys: string[];
  subjectKey: string;
  title: string;
  users: string[] | null;
  saleId: string | null;
}

@Injectable()
export class AntiCollusionService {
  private readonly logger = new Logger(AntiCollusionService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /** Lit le flag (défaut OFF) ; fail-open → false si erreur. */
  private async isEnabled(): Promise<boolean> {
    try {
      const rows = await this.dataSource.query(
        `SELECT enabled FROM mazadtn.security_feature_flags WHERE key = 'security.collusion.enabled' LIMIT 1`,
      );
      return rows?.[0]?.enabled === true;
    } catch {
      return false;
    }
  }

  /** Scan planifié (horaire), gated. Inerte si flag OFF. */
  @Cron('0 17 * * * *')
  async scheduledScan(): Promise<void> {
    if (!(await this.isEnabled())) return;
    await this.runScan('scheduled');
  }

  /**
   * Lance un scan anti-collusion. Retourne un résumé. Ne lève jamais, ne bloque rien.
   */
  async runScan(source = 'manual'): Promise<{ enabled: boolean; candidates: number; alertsCreated: number }> {
    if (!(await this.isEnabled())) {
      return { enabled: false, candidates: 0, alertsCreated: 0 };
    }
    let alertsCreated = 0;
    let candidates = 0;
    try {
      const groups: CollusionCandidate[] = [
        ...(await this.detectSameIpMultiAccount()),
        ...(await this.detectSamePhoneMultiAccount()),
        ...(await this.detectRepeatedSameSales()),
      ];
      candidates = groups.length;
      for (const g of groups) {
        const decision = decideCollusion(g.ruleKeys);
        if (!decision.shouldAlert) continue;
        if (await this.createAlert(g, decision, source)) alertsCreated++;
      }
    } catch (e: any) {
      this.logger.warn(`runScan non bloquant: ${e?.message}`);
    }
    this.logger.log(`[anti-collusion] scan(${source}): candidates=${candidates} alerts=${alertsCreated}`);
    return { enabled: true, candidates, alertsCreated };
  }

  // ── Détections (best-effort, fail-open → []) ──

  /** R1 — même IP (hachée), plusieurs comptes distincts (events 30j). */
  private async detectSameIpMultiAccount(): Promise<CollusionCandidate[]> {
    try {
      const rows = await this.dataSource.query(
        `SELECT ip_hash, COUNT(DISTINCT user_id) c, array_agg(DISTINCT user_id) AS users
           FROM mazadtn.security_events
          WHERE ip_hash IS NOT NULL AND user_id IS NOT NULL
            AND created_at > NOW()-INTERVAL '30 days'
          GROUP BY ip_hash HAVING COUNT(DISTINCT user_id) >= 3
          LIMIT 100`,
      );
      return (rows || []).map((r: any) => ({
        ruleKeys: ['R1'],
        subjectKey: `ip:${r.ip_hash}`,
        title: `Multi-comptes sur une même IP (${r.c} comptes)`,
        users: r.users || null,
        saleId: null,
      }));
    } catch {
      return [];
    }
  }

  /** R2 — même téléphone, plusieurs comptes. */
  private async detectSamePhoneMultiAccount(): Promise<CollusionCandidate[]> {
    try {
      const rows = await this.dataSource.query(
        `SELECT COUNT(*) c, array_agg(id) AS users
           FROM mazadtn.users
          WHERE phone IS NOT NULL AND phone <> ''
          GROUP BY phone HAVING COUNT(*) >= 2
          LIMIT 100`,
      );
      return (rows || []).map((r: any, i: number) => ({
        ruleKeys: ['R2'],
        subjectKey: `phone:${(r.users && r.users[0]) || i}`,
        title: `Multi-comptes même téléphone (${r.c} comptes)`,
        users: r.users || null,
        saleId: null,
      }));
    } catch {
      return [];
    }
  }

  /** R4 — participation répétée des mêmes enchérisseurs aux mêmes ventes (best-effort). */
  private async detectRepeatedSameSales(): Promise<CollusionCandidate[]> {
    try {
      const rows = await this.dataSource.query(
        `SELECT l.sale_id, COUNT(DISTINCT b.bidder_user_id) bidders
           FROM mazadtn.bids b JOIN mazadtn.lots l ON l.id = b.lot_id
          WHERE b.created_at > NOW()-INTERVAL '30 days' AND l.sale_id IS NOT NULL
          GROUP BY l.sale_id HAVING COUNT(*) >= 20 AND COUNT(DISTINCT b.bidder_user_id) <= 3
          LIMIT 100`,
      );
      // Beaucoup d'enchères mais très peu d'enchérisseurs distincts → suspicion d'enchères croisées.
      return (rows || []).map((r: any) => ({
        ruleKeys: ['R4', 'R6'],
        subjectKey: `sale:${r.sale_id}`,
        title: `Enchères concentrées sur peu de comptes (vente)`,
        users: null,
        saleId: r.sale_id,
      }));
    } catch {
      return [];
    }
  }

  /** Crée une alerte fraud_alerts + security_event + audit (best-effort, dédupliqué). */
  private async createAlert(
    g: CollusionCandidate,
    decision: ReturnType<typeof decideCollusion>,
    source: string,
  ): Promise<boolean> {
    const dedupe = collusionDedupeKey(decision.alertType, g.subjectKey);
    try {
      const exists = await this.dataSource.query(
        `SELECT 1 FROM mazadtn.fraud_alerts
          WHERE dedupe_key = $1 AND lower(status) NOT IN ('closed','false_positive') LIMIT 1`,
        [dedupe],
      );
      if (exists?.length) return false;

      await this.dataSource.query(
        `INSERT INTO mazadtn.fraud_alerts
           (alert_type, severity, status, title, description, evidence_json, dedupe_key,
            source, risk_score, sale_id, user_id, created_at, updated_at)
         VALUES ($1, $2, 'open', $3, $4, $5::jsonb, $6, 'engine', $7, $8, $9, NOW(), NOW())`,
        [
          decision.alertType,
          decision.severity,
          g.title,
          `Suspicion de collusion (revue humaine requise). Règles: ${g.ruleKeys.join(', ')}.`,
          JSON.stringify({
            rules: g.ruleKeys,
            score: decision.score,
            level: decision.level,
            users: g.users,
            reviewRequired: true,
            monitorOnly: true,
          }),
          dedupe,
          decision.score,
          g.saleId,
          Array.isArray(g.users) ? g.users[0] : null,
        ],
      );

      // security_event REVIEW_REQUIRED (jamais bloquant)
      await this.dataSource.query(
        `INSERT INTO mazadtn.security_events
           (user_id, route, method, risk_score, event_type, decision, metadata)
         VALUES ($1, 'anti-collusion-scan', 'BATCH', $2, 'COLLUSION_RULE_TRIGGERED', 'REVIEW_REQUIRED', $3::jsonb)`,
        [
          Array.isArray(g.users) ? g.users[0] : null,
          decision.score,
          JSON.stringify({ rules: g.ruleKeys, alertType: decision.alertType, monitorOnly: true }),
        ],
      );

      // Audit append-only
      await this.dataSource.query(
        `INSERT INTO mazadtn.security_audit_actions (actor_role, action, target_type, metadata)
         VALUES ('system', 'COLLUSION_ALERT_CREATED', 'anti_collusion', $1::jsonb)`,
        [JSON.stringify({ alertType: decision.alertType, score: decision.score, source, subject: g.subjectKey })],
      );
      return true;
    } catch (e: any) {
      this.logger.warn(`createAlert non bloquant: ${e?.message}`);
      return false;
    }
  }

  /** Résumé des alertes collusion (lecture seule, pour dashboard admin). */
  async summary(): Promise<any> {
    try {
      const byType = await this.dataSource.query(
        `SELECT alert_type AS k, COUNT(*) n FROM mazadtn.fraud_alerts
          WHERE source='engine' AND alert_type IN
                ('COLLUSION_SUSPECTED','MULTI_ACCOUNT_SUSPECTED','SELF_BID_SUSPECTED','PRICE_INFLATION_SUSPECTED')
            AND lower(status) NOT IN ('closed','false_positive')
          GROUP BY alert_type ORDER BY n DESC`,
      );
      const total = byType.reduce((a: number, r: any) => a + Number(r.n), 0);
      return { total, byType: byType.map((r: any) => ({ key: r.k, count: Number(r.n) })), monitorOnly: true };
    } catch {
      return { total: 0, byType: [], monitorOnly: true };
    }
  }
}
