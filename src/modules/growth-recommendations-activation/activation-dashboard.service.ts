import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * ActivationDashboardService — observabilité shadow (lecture seule, jamais de PII).
 * Dérive des tables growth_recommendation_exposures/decisions/feedback/quality_metrics.
 */
@Injectable()
export class ActivationDashboardService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private async q(sql: string, params: any[] = []): Promise<any[]> {
    try { return (await this.ds.query(sql, params)) ?? []; } catch { return []; }
  }

  async overview() {
    const rows = await this.q(
      `SELECT
         (SELECT COUNT(*) FROM mazadtn.growth_recommendation_exposures) AS exposures,
         (SELECT COUNT(*) FROM mazadtn.growth_recommendation_decisions) AS decisions,
         (SELECT COUNT(*) FROM mazadtn.growth_recommendation_feedback) AS feedback,
         (SELECT COUNT(*) FILTER (WHERE decision='alert_enriched') FROM mazadtn.growth_recommendation_decisions WHERE context='smart_alert') AS alerts_enriched,
         (SELECT COUNT(*) FROM mazadtn.growth_recommendation_decisions WHERE context='smart_alert') AS alerts_total`,
    );
    const r = rows?.[0] ?? {};
    const enriched = Number(r.alerts_enriched ?? 0);
    const alertsTotal = Number(r.alerts_total ?? 0);
    return {
      exposures: Number(r.exposures ?? 0),
      decisions: Number(r.decisions ?? 0),
      feedback: Number(r.feedback ?? 0),
      alertsEnriched: enriched,
      alertsTotal,
      alertEnrichedRate: alertsTotal ? +(enriched / alertsTotal).toFixed(3) : 0,
    };
  }

  exposures(limit = 50) {
    return this.q(
      `SELECT id, user_id, context, lot_id, sale_id, score, rank, source, exposed_at, created_at
       FROM mazadtn.growth_recommendation_exposures ORDER BY created_at DESC LIMIT $1`,
      [Math.min(limit, 200)],
    );
  }

  decisions(limit = 50) {
    return this.q(
      `SELECT id, user_id, context, lot_id, sale_id, match_id, score, rank, decision, source, created_at
       FROM mazadtn.growth_recommendation_decisions ORDER BY created_at DESC LIMIT $1`,
      [Math.min(limit, 200)],
    );
  }

  /** Feedback agrégé par type + total (taux de feedback shadow). */
  feedback() {
    return this.q(
      `SELECT feedback_type, COUNT(*) AS n FROM mazadtn.growth_recommendation_feedback
       GROUP BY feedback_type ORDER BY n DESC`,
    );
  }

  /** Distribution des scores exposés. */
  scoreDistribution() {
    return this.q(
      `SELECT (score/10)*10 AS bucket, COUNT(*) AS n
       FROM mazadtn.growth_recommendation_exposures GROUP BY bucket ORDER BY bucket`,
    );
  }

  /** Top / low scores exposés. */
  topScores(limit = 20) {
    return this.q(
      `SELECT user_id, lot_id, score, context FROM mazadtn.growth_recommendation_exposures
       ORDER BY score DESC LIMIT $1`, [Math.min(limit, 100)],
    );
  }
  lowScores(limit = 20) {
    return this.q(
      `SELECT user_id, lot_id, score, context FROM mazadtn.growth_recommendation_exposures
       WHERE score > 0 ORDER BY score ASC LIMIT $1`, [Math.min(limit, 100)],
    );
  }

  /** Utilisateurs sans profil d'intérêt (proxy du fallback rate). */
  async usersWithoutProfile() {
    const rows = await this.q(
      `SELECT
         (SELECT COUNT(*) FROM mazadtn.users) AS total_users,
         (SELECT COUNT(DISTINCT user_id) FROM mazadtn.growth_interest_scores) AS with_profile`,
    );
    const r = rows?.[0] ?? {};
    const total = Number(r.total_users ?? 0);
    const withP = Number(r.with_profile ?? 0);
    return { totalUsers: total, withProfile: withP, withoutProfile: Math.max(0, total - withP) };
  }

  /** Alertes enrichies shadow (contextes smart_alert). */
  alertsEnriched(limit = 50) {
    return this.q(
      `SELECT user_id, lot_id, match_id, score, rank, decision, created_at
       FROM mazadtn.growth_recommendation_decisions WHERE context='smart_alert'
       ORDER BY created_at DESC LIMIT $1`, [Math.min(limit, 200)],
    );
  }
}
