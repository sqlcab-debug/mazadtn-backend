import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

export interface CachedRecommendations {
  payload: any;
  computedAt: string;
  fromCache: true;
}

/**
 * RecommendationCacheService — cache interne (Phase 5) : TTL configurable, invalidation,
 * warm-up, snapshot. Objectif : ne jamais recalculer inutilement. Persistant
 * (growth_recommendation_cache) → survit aux redéploiements. Compteur de hits pour le
 * cache hit ratio. Ne lève jamais.
 */
@Injectable()
export class RecommendationCacheService {
  private readonly stats = { hits: 0, misses: 0, sets: 0 };

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  getStats() {
    const total = this.stats.hits + this.stats.misses;
    return { ...this.stats, hitRatio: total ? +(this.stats.hits / total).toFixed(3) : 0 };
  }

  /** Retourne l'entrée si fraîche (non expirée), sinon null. Incrémente hits/misses. */
  async get(userId: string, scope: string): Promise<CachedRecommendations | null> {
    try {
      const rows = await this.ds.query(
        `SELECT payload, computed_at FROM mazadtn.growth_recommendation_cache
         WHERE user_id=$1 AND scope=$2 AND expires_at > NOW()`,
        [userId, scope],
      );
      if (rows?.length) {
        this.stats.hits++;
        await this.ds.query(
          `UPDATE mazadtn.growth_recommendation_cache SET hits = hits + 1 WHERE user_id=$1 AND scope=$2`,
          [userId, scope],
        );
        return { payload: rows[0].payload, computedAt: rows[0].computed_at, fromCache: true };
      }
    } catch {
      /* traité comme miss */
    }
    this.stats.misses++;
    return null;
  }

  /** Écrit/actualise l'entrée avec TTL. */
  async set(userId: string, scope: string, payload: any, ttlSeconds: number): Promise<void> {
    try {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_recommendation_cache (user_id, scope, payload, hits, computed_at, expires_at)
         VALUES ($1,$2,$3,0,NOW(), NOW() + ($4 || ' seconds')::interval)
         ON CONFLICT (user_id, scope) DO UPDATE SET
           payload=$3, computed_at=NOW(), expires_at=NOW() + ($4 || ' seconds')::interval`,
        [userId, scope, JSON.stringify(payload), String(Math.max(1, ttlSeconds))],
      );
      this.stats.sets++;
    } catch {
      /* non bloquant */
    }
  }

  /** Invalide un utilisateur (toutes portées ou une). */
  async invalidate(userId: string, scope?: string): Promise<void> {
    try {
      if (scope) {
        await this.ds.query(`DELETE FROM mazadtn.growth_recommendation_cache WHERE user_id=$1 AND scope=$2`, [userId, scope]);
      } else {
        await this.ds.query(`DELETE FROM mazadtn.growth_recommendation_cache WHERE user_id=$1`, [userId]);
      }
    } catch {
      /* non bloquant */
    }
  }

  /** Purge les entrées expirées (maintenance). */
  async purgeExpired(): Promise<number> {
    try {
      const r = await this.ds.query(
        `DELETE FROM mazadtn.growth_recommendation_cache WHERE expires_at <= NOW() RETURNING user_id`,
      );
      return Array.isArray(r) ? r.length : 0;
    } catch {
      return 0;
    }
  }

  /** Ratio global persistant (dashboard). */
  async hitRatioPersisted() {
    const rows = await this.ds.query(
      `SELECT COALESCE(SUM(hits),0) AS hits, COUNT(*) AS entries FROM mazadtn.growth_recommendation_cache`,
    ).catch(() => []);
    const r = rows?.[0] ?? {};
    return { hits: Number(r.hits ?? 0), entries: Number(r.entries ?? 0) };
  }
}
