import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * RecommendationsDashboardService — observabilité (lecture seule, jamais de PII).
 * Toutes les métriques dérivent des tables growth_recommendation_*. Aucune action externe.
 */
@Injectable()
export class RecommendationsDashboardService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private async q(sql: string, params: any[] = []): Promise<any[]> {
    try {
      return (await this.ds.query(sql, params)) ?? [];
    } catch {
      return [];
    }
  }

  /** Top recommandations (scores les plus élevés). */
  topRecommendations(limit = 50) {
    return this.q(
      `SELECT user_id, lot_id, sale_id, score, explanation, computed_at
       FROM mazadtn.growth_recommendation_scores ORDER BY score DESC, computed_at DESC LIMIT $1`,
      [Math.min(limit, 200)],
    );
  }

  /** Distribution des scores (tranches de 10). */
  scoreDistribution() {
    return this.q(
      `SELECT (score/10)*10 AS bucket, COUNT(*) AS n
       FROM mazadtn.growth_recommendation_scores GROUP BY bucket ORDER BY bucket`,
    );
  }

  /** Top catégories recommandées. */
  topCategories(limit = 20) {
    return this.q(
      `SELECT l.category_id, COUNT(*) AS n, ROUND(AVG(rs.score)) AS avg_score
       FROM mazadtn.growth_recommendation_scores rs
       JOIN mazadtn.lots l ON l.id = rs.lot_id
       GROUP BY l.category_id ORDER BY n DESC LIMIT $1`,
      [Math.min(limit, 100)],
    );
  }

  /** Top vendeurs recommandés. */
  topSellers(limit = 20) {
    return this.q(
      `SELECT l.seller_id, COUNT(*) AS n, ROUND(AVG(rs.score)) AS avg_score
       FROM mazadtn.growth_recommendation_scores rs
       JOIN mazadtn.lots l ON l.id = rs.lot_id
       GROUP BY l.seller_id ORDER BY n DESC LIMIT $1`,
      [Math.min(limit, 100)],
    );
  }

  /** Heatmap catégorie × région des lots recommandés. */
  heatmap(limit = 50) {
    return this.q(
      `SELECT l.category_id AS category, l.location_governorate AS region, COUNT(*) AS n
       FROM mazadtn.growth_recommendation_scores rs
       JOIN mazadtn.lots l ON l.id = rs.lot_id
       WHERE l.location_governorate IS NOT NULL
       GROUP BY l.category_id, l.location_governorate ORDER BY n DESC LIMIT $1`,
      [Math.min(limit, 200)],
    );
  }

  /** Temps de calcul (ms) : moyenne / max / dernières valeurs. */
  async computeTime() {
    const rows = await this.q(
      `SELECT ROUND(AVG(compute_ms)) AS avg_ms, MAX(compute_ms) AS max_ms, COUNT(*) AS n
       FROM mazadtn.growth_recommendation_history WHERE compute_ms IS NOT NULL`,
    );
    const r = rows?.[0] ?? {};
    return { avgMs: Number(r.avg_ms ?? 0), maxMs: Number(r.max_ms ?? 0), samples: Number(r.n ?? 0) };
  }

  /** Cache hit ratio (persisté). */
  async cacheHitRatio() {
    const rows = await this.q(
      `SELECT COALESCE(SUM(hits),0) AS hits, COUNT(*) AS entries,
              COUNT(*) FILTER (WHERE expires_at > NOW()) AS fresh
       FROM mazadtn.growth_recommendation_cache`,
    );
    const r = rows?.[0] ?? {};
    return { hits: Number(r.hits ?? 0), entries: Number(r.entries ?? 0), fresh: Number(r.fresh ?? 0) };
  }

  /** Profils vides (aucune recommandation produite). */
  async emptyProfiles() {
    const rows = await this.q(
      `SELECT COUNT(*) FILTER (WHERE result_count = 0) AS empty,
              COUNT(*) AS total FROM mazadtn.growth_recommendation_profiles`,
    );
    const r = rows?.[0] ?? {};
    return { empty: Number(r.empty ?? 0), total: Number(r.total ?? 0) };
  }

  /** Échantillon d'explications (Phase 4/7). */
  explanations(limit = 20) {
    return this.q(
      `SELECT user_id, lot_id, score, explanation
       FROM mazadtn.growth_recommendation_scores
       WHERE jsonb_array_length(explanation) > 0
       ORDER BY score DESC LIMIT $1`,
      [Math.min(limit, 100)],
    );
  }

  /** Vue d'ensemble. */
  async overview() {
    const rows = await this.q(
      `SELECT
         (SELECT COUNT(*) FROM mazadtn.growth_recommendation_profiles) AS profiles,
         (SELECT COUNT(*) FROM mazadtn.growth_recommendation_scores) AS scores,
         (SELECT COUNT(*) FROM mazadtn.growth_recommendation_cache WHERE expires_at > NOW()) AS cached`,
    );
    const r = rows?.[0] ?? {};
    return { profiles: Number(r.profiles ?? 0), scores: Number(r.scores ?? 0), cachedFresh: Number(r.cached ?? 0) };
  }

  /** Vue agrégée complète (admin). */
  async full() {
    const [overview, scoreDistribution, topCategories, topSellers, computeTime, cacheHitRatio, emptyProfiles] =
      await Promise.all([
        this.overview(), this.scoreDistribution(), this.topCategories(), this.topSellers(),
        this.computeTime(), this.cacheHitRatio(), this.emptyProfiles(),
      ]);
    return { overview, scoreDistribution, topCategories, topSellers, computeTime, cacheHitRatio, emptyProfiles };
  }
}
