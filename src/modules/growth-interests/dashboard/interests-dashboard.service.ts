import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { InterestDimension, PROFILE_STALE_DAYS } from '../growth-interests.constants';

/**
 * InterestsDashboardService — observabilité (lecture seule, jamais de PII sensible).
 * Toutes les métriques dérivent des tables growth_interest_*. Aucune action externe.
 */
@Injectable()
export class InterestsDashboardService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private async q(sql: string, params: any[] = []): Promise<any[]> {
    try {
      return (await this.ds.query(sql, params)) ?? [];
    } catch {
      return [];
    }
  }

  private topByDimension(dimension: InterestDimension, limit = 20) {
    return this.q(
      `SELECT key, COUNT(*) AS users, ROUND(AVG(score_0_100)) AS avg_score, SUM(score_0_100) AS total
       FROM mazadtn.growth_interest_scores WHERE dimension=$1
       GROUP BY key ORDER BY total DESC LIMIT $2`,
      [dimension, Math.min(limit, 100)],
    );
  }

  /** Catégories : la `key` est un UUID → on résout le nom (name_fr), fallback = key. */
  topCategories(limit = 20) {
    return this.q(
      `SELECT s.key,
              COALESCE(c.name_fr, s.key) AS label,
              COUNT(*) AS users, ROUND(AVG(s.score_0_100)) AS avg_score, SUM(s.score_0_100) AS total
         FROM mazadtn.growth_interest_scores s
         LEFT JOIN mazadtn.categories c ON c.id::text = s.key
        WHERE s.dimension=$1
        GROUP BY s.key, c.name_fr
        ORDER BY total DESC LIMIT $2`,
      [InterestDimension.CATEGORY, Math.min(limit, 100)],
    );
  }
  topCities(limit = 20) { return this.topByDimension(InterestDimension.CITY, limit); }
  /** Vendeurs : la `key` est un UUID → on résout le nom (display_name/company_name), fallback = key. */
  topSellers(limit = 20) {
    return this.q(
      `SELECT s.key,
              COALESCE(sel.display_name, sel.company_name, s.key) AS label,
              COUNT(*) AS users, ROUND(AVG(s.score_0_100)) AS avg_score, SUM(s.score_0_100) AS total
         FROM mazadtn.growth_interest_scores s
         LEFT JOIN mazadtn.sellers sel ON sel.id::text = s.key
        WHERE s.dimension=$1
        GROUP BY s.key, sel.display_name, sel.company_name
        ORDER BY total DESC LIMIT $2`,
      [InterestDimension.SELLER, Math.min(limit, 100)],
    );
  }
  topBudgets(limit = 20) { return this.topByDimension(InterestDimension.PRICE_BAND, limit); }

  /** Distribution des scores (histogramme par tranches de 10). */
  scoreDistribution() {
    return this.q(
      `SELECT (score_0_100 / 10) * 10 AS bucket, COUNT(*) AS n
       FROM mazadtn.growth_interest_scores GROUP BY bucket ORDER BY bucket`,
    );
  }

  /** Évolution des intérêts dans le temps (signaux par jour). */
  evolution(days = 30) {
    return this.q(
      `SELECT date_trunc('day', created_at) AS day, COUNT(*) AS n
       FROM mazadtn.growth_interest_history
       WHERE created_at > NOW() - ($1 || ' days')::interval
       GROUP BY day ORDER BY day`,
      [Math.min(days, 180)],
    );
  }

  /** Heatmap catégorie × région (catégorie/région dominante par utilisateur). */
  heatmap(limit = 50) {
    return this.q(
      `WITH tc AS (
         SELECT DISTINCT ON (user_id) user_id, key AS category
         FROM mazadtn.growth_interest_scores WHERE dimension='category'
         ORDER BY user_id, score_0_100 DESC
       ), tr AS (
         SELECT DISTINCT ON (user_id) user_id, key AS region
         FROM mazadtn.growth_interest_scores WHERE dimension='region'
         ORDER BY user_id, score_0_100 DESC
       )
       SELECT COALESCE(c.name_fr, tc.category) AS category, tr.region, COUNT(*) AS n
       FROM tc JOIN tr ON tr.user_id = tc.user_id
       LEFT JOIN mazadtn.categories c ON c.id::text = tc.category
       GROUP BY COALESCE(c.name_fr, tc.category), tr.region ORDER BY n DESC LIMIT $1`,
      [Math.min(limit, 200)],
    );
  }

  /** Segments générés (interest.*). */
  segmentsGenerated() {
    return this.q(
      `SELECT segment_key, COUNT(DISTINCT user_id) AS users
       FROM mazadtn.growth_user_segments WHERE segment_key LIKE 'interest.%'
       GROUP BY segment_key ORDER BY users DESC`,
    );
  }

  /** Profils obsolètes (non recalculés depuis PROFILE_STALE_DAYS). */
  staleProfiles(limit = 50) {
    return this.q(
      `SELECT user_id, computed_at, activity_level
       FROM mazadtn.growth_interest_profiles
       WHERE computed_at IS NULL OR computed_at < NOW() - ($2 || ' days')::interval
       ORDER BY computed_at ASC NULLS FIRST LIMIT $1`,
      [Math.min(limit, 200), PROFILE_STALE_DAYS],
    );
  }

  /** Utilisateurs sans profil d'intérêt. */
  async usersWithoutProfile() {
    const rows = await this.q(
      `SELECT
         (SELECT COUNT(*) FROM mazadtn.users) AS total_users,
         (SELECT COUNT(*) FROM mazadtn.growth_interest_profiles) AS profiles`,
    );
    const r = rows?.[0] ?? {};
    const total = Number(r.total_users ?? 0);
    const profiles = Number(r.profiles ?? 0);
    return { totalUsers: total, profiles, withoutProfile: Math.max(0, total - profiles) };
  }

  /** Vue d'ensemble (compteurs). */
  async overview() {
    const rows = await this.q(
      `SELECT
         (SELECT COUNT(*) FROM mazadtn.growth_interest_profiles) AS profiles,
         (SELECT COUNT(*) FROM mazadtn.growth_interest_scores) AS scores,
         (SELECT COUNT(*) FROM mazadtn.growth_interest_events) AS events,
         (SELECT COUNT(DISTINCT user_id) FROM mazadtn.growth_user_segments WHERE segment_key LIKE 'interest.%') AS segmented`,
    );
    const r = rows?.[0] ?? {};
    return {
      profiles: Number(r.profiles ?? 0),
      scores: Number(r.scores ?? 0),
      events: Number(r.events ?? 0),
      segmentedUsers: Number(r.segmented ?? 0),
    };
  }

  /** Profil complet d'un utilisateur (admin ou soi-même). */
  async userProfile(userId: string) {
    const profile = (await this.q(
      `SELECT user_id, top_category, top_city, top_seller, budget_band, activity_level,
              segments, score_summary, event_count, last_activity_at, computed_at
       FROM mazadtn.growth_interest_profiles WHERE user_id=$1`,
      [userId],
    ))?.[0] ?? null;
    const scores = await this.q(
      `SELECT dimension, key, score_0_100, event_count, last_event_at
       FROM mazadtn.growth_interest_scores WHERE user_id=$1
       ORDER BY dimension, score_0_100 DESC LIMIT 200`,
      [userId],
    );
    return { profile, scores };
  }

  /** Vue agrégée complète (admin). */
  async full() {
    const [overview, topCategories, topCities, topSellers, topBudgets, scoreDistribution, segmentsGenerated, usersWithoutProfile] =
      await Promise.all([
        this.overview(), this.topCategories(), this.topCities(), this.topSellers(),
        this.topBudgets(), this.scoreDistribution(), this.segmentsGenerated(), this.usersWithoutProfile(),
      ]);
    return { overview, topCategories, topCities, topSellers, topBudgets, scoreDistribution, segmentsGenerated, usersWithoutProfile };
  }
}
