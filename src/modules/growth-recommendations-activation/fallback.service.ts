import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { RecommendationService } from '../growth-recommendations/engine/recommendation.service';
import { RecoScope } from '../growth-recommendations/growth-recommendations.constants';
import { FallbackReason } from './activation.constants';

/**
 * FallbackService — stratégie de repli EXPLICABLE (Phase 6) pour un utilisateur sans
 * Interest Graph ou un visiteur anonyme. Réutilise le Recommendation Core en mode anonyme
 * (score piloté par popularité/récence/disponibilité) + listes agrégées explicables.
 * SHADOW, lecture seule, ne lève jamais.
 */
@Injectable()
export class FallbackService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly reco: RecommendationService,
  ) {}

  private async q(sql: string, params: any[] = []): Promise<any[]> {
    try { return (await this.ds.query(sql, params)) ?? []; } catch { return []; }
  }

  /** Fallback complet : lots (via reco anonyme) + listes explicables. */
  async compute(reason: FallbackReason, scope: RecoScope = RecoScope.LOTS): Promise<any> {
    const anon = await this.reco.recommendAnonymous(scope);
    const [popularCategories, endingSoonSales, recentActiveLots] = await Promise.all([
      this.popularCategories(), this.endingSoonSales(), this.recentActiveLots(),
    ]);
    return {
      fallback: true,
      reason,
      explanation: this.reasonLabel(reason),
      scope,
      items: anon.items ?? [],
      supplementary: {
        popularCategories,     // catégories populaires
        endingSoonSales,       // ventes proches de la fin
        recentActiveLots,      // lots actifs récents
      },
    };
  }

  private reasonLabel(reason: FallbackReason): string {
    switch (reason) {
      case FallbackReason.NO_PROFILE: return 'Aucun profil d’intérêt — repli sur popularité/récence';
      case FallbackReason.ANONYMOUS: return 'Visiteur non connecté — recommandations génériques';
      case FallbackReason.EMPTY_RESULT: return 'Aucun résultat personnalisé — repli générique';
    }
  }

  /** Catégories populaires (par activité d'enchères des lots actifs). */
  private popularCategories(limit = 10) {
    return this.q(
      `SELECT l.category_id, COUNT(*) AS lots, COALESCE(SUM(l.bid_count),0) AS bids
       FROM mazadtn.lots l
       WHERE l.deleted_at IS NULL AND l.status IN ('active','upcoming')
       GROUP BY l.category_id ORDER BY bids DESC, lots DESC LIMIT $1`,
      [limit],
    );
  }

  /** Ventes proches de la fin (dans les 72 h). */
  private endingSoonSales(limit = 10) {
    return this.q(
      `SELECT id, title, ends_at FROM mazadtn.sales
       WHERE deleted_at IS NULL AND status = 'active' AND ends_at IS NOT NULL
         AND ends_at > NOW() AND ends_at < NOW() + INTERVAL '72 hours'
       ORDER BY ends_at ASC LIMIT $1`,
      [limit],
    );
  }

  /** Lots actifs récents avec forte activité. */
  private recentActiveLots(limit = 10) {
    return this.q(
      `SELECT id, sale_id, title, bid_count, view_count, created_at
       FROM mazadtn.lots
       WHERE deleted_at IS NULL AND status IN ('active','upcoming')
         AND (ends_at IS NULL OR ends_at > NOW())
       ORDER BY (COALESCE(bid_count,0)*2 + COALESCE(view_count,0)/10) DESC, created_at DESC LIMIT $1`,
      [limit],
    );
  }
}
