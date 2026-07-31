import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * QualityMetricsService — métriques de qualité shadow (Phase 9). Calcule des indicateurs
 * dérivés des tables growth_recommendation_* et de l'Interest Graph, puis les persiste dans
 * growth_recommendation_quality_metrics. Lecture seule, ne lève jamais.
 */
@Injectable()
export class QualityMetricsService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private async scalar(sql: string, params: any[] = [], def = 0): Promise<number> {
    try {
      const r = await this.ds.query(sql, params);
      const v = Number(r?.[0]?.v);
      return Number.isFinite(v) ? v : def;
    } catch {
      return def;
    }
  }

  async compute(): Promise<Record<string, number>> {
    const average_score = await this.scalar(
      `SELECT COALESCE(AVG(score),0) AS v FROM mazadtn.growth_recommendation_scores`,
    );
    const empty_recommendation_rate = await this.scalar(
      `SELECT CASE WHEN COUNT(*)=0 THEN 0
                   ELSE COUNT(*) FILTER (WHERE result_count=0)::numeric / COUNT(*) END AS v
       FROM mazadtn.growth_recommendation_profiles`,
    );
    const profile_coverage = await this.scalar(
      `SELECT CASE WHEN (SELECT COUNT(*) FROM mazadtn.users)=0 THEN 0
                   ELSE (SELECT COUNT(DISTINCT user_id) FROM mazadtn.growth_interest_scores)::numeric
                        / (SELECT COUNT(*) FROM mazadtn.users) END AS v`,
    );
    // fallback_rate ≈ utilisateurs recommandés SANS profil d'intérêt / utilisateurs recommandés.
    const fallback_rate = await this.scalar(
      `WITH ru AS (SELECT DISTINCT user_id FROM mazadtn.growth_recommendation_scores)
       SELECT CASE WHEN (SELECT COUNT(*) FROM ru)=0 THEN 0
                   ELSE (SELECT COUNT(*) FROM ru WHERE user_id NOT IN
                          (SELECT DISTINCT user_id FROM mazadtn.growth_interest_scores))::numeric
                        / (SELECT COUNT(*) FROM ru) END AS v`,
    );
    const alert_match_enriched_rate = await this.scalar(
      `SELECT CASE WHEN COUNT(*)=0 THEN 0
                   ELSE COUNT(*) FILTER (WHERE decision='alert_enriched')::numeric / COUNT(*) END AS v
       FROM mazadtn.growth_recommendation_decisions WHERE context='smart_alert'`,
    );
    const cache_hit_ratio = await this.scalar(
      `SELECT CASE WHEN (SUM(hits)+COUNT(*))=0 THEN 0
                   ELSE SUM(hits)::numeric / (SUM(hits)+COUNT(*)) END AS v
       FROM mazadtn.growth_recommendation_cache`,
    );
    const explanation_completeness = await this.scalar(
      `SELECT CASE WHEN COUNT(*)=0 THEN 0
                   ELSE COUNT(*) FILTER (WHERE jsonb_array_length(explanation)>0)::numeric / COUNT(*) END AS v
       FROM mazadtn.growth_recommendation_scores`,
    );
    // top_category_alignment : part des expositions dont la catégorie du lot = top catégorie d'intérêt de l'utilisateur.
    const top_category_alignment = await this.scalar(
      `WITH tc AS (
         SELECT DISTINCT ON (user_id) user_id, key AS category
         FROM mazadtn.growth_interest_scores WHERE dimension='category'
         ORDER BY user_id, score_0_100 DESC
       )
       SELECT CASE WHEN COUNT(*)=0 THEN 0
                   ELSE COUNT(*) FILTER (WHERE l.category_id::text = tc.category)::numeric / COUNT(*) END AS v
       FROM mazadtn.growth_recommendation_exposures e
       JOIN mazadtn.lots l ON l.id = e.lot_id
       JOIN tc ON tc.user_id = e.user_id`,
    );

    const metrics: Record<string, number> = {
      average_score: round(average_score, 2),
      fallback_rate: round(fallback_rate, 4),
      empty_recommendation_rate: round(empty_recommendation_rate, 4),
      profile_coverage: round(profile_coverage, 4),
      alert_match_enriched_rate: round(alert_match_enriched_rate, 4),
      top_category_alignment: round(top_category_alignment, 4),
      cache_hit_ratio: round(cache_hit_ratio, 4),
      explanation_completeness: round(explanation_completeness, 4),
    };

    // Persistance (une ligne par métrique).
    for (const [key, value] of Object.entries(metrics)) {
      try {
        await this.ds.query(
          `INSERT INTO mazadtn.growth_recommendation_quality_metrics (metric_key, value, "window") VALUES ($1,$2,'all')`,
          [key, value],
        );
      } catch {
        /* non bloquant */
      }
    }
    return metrics;
  }

  /** Dernières valeurs persistées (dashboard). */
  latest() {
    return this.ds.query(
      `SELECT DISTINCT ON (metric_key) metric_key, value, "window", computed_at
       FROM mazadtn.growth_recommendation_quality_metrics
       ORDER BY metric_key, computed_at DESC`,
    ).catch(() => []);
  }
}

function round(v: number, d: number): number {
  const f = Math.pow(10, d);
  return Math.round(Number(v) * f) / f;
}
