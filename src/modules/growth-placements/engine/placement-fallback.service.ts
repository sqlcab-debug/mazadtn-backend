import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { RecommendationService } from '../../growth-recommendations/engine/recommendation.service';
import { RecoScope } from '../../growth-recommendations/growth-recommendations.constants';
import { FallbackStrategy } from '../growth-placements.constants';

export interface PlacementItem {
  itemType: 'lot' | 'sale';
  id: string;
  title?: string | null;
  score?: number;
  reason?: string;
}

/**
 * PlacementFallbackService — replis EXPLICABLES (Phase 4) quand il n'y a pas de
 * recommandation (utilisateur sans profil, moteur froid). Lecture seule du catalogue.
 * Réutilise le Recommendation Core (mode anonyme) pour `reco_anonymous`. Ne lève jamais.
 */
@Injectable()
export class PlacementFallbackService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly reco: RecommendationService,
  ) {}

  private async q(sql: string, params: any[] = []): Promise<any[]> {
    try { return (await this.ds.query(sql, params)) ?? []; } catch { return []; }
  }

  async resolve(strategy: string, size: number): Promise<{ items: PlacementItem[]; source: string }> {
    const n = Math.max(1, Math.min(size || 8, 50));
    switch (strategy) {
      case FallbackStrategy.RECO_ANONYMOUS: {
        const r = await this.reco.recommendAnonymous(RecoScope.LOTS).catch(() => null);
        const items = (r?.items ?? []).slice(0, n).map((it: any): PlacementItem => ({
          itemType: 'lot', id: it.lotId, score: it.score, reason: 'reco froide (popularité/récence)',
        }));
        return { items, source: 'reco_anonymous' };
      }
      case FallbackStrategy.POPULAR_SALES:
        return { source: 'popular_sales', items: await this.popularSales(n) };
      case FallbackStrategy.RECENT_SALES:
        return { source: 'recent_sales', items: await this.recentSales(n) };
      case FallbackStrategy.ENDING_SOON:
        return { source: 'ending_soon', items: await this.endingSoonSales(n) };
      case FallbackStrategy.CATALOG:
        return { source: 'catalog', items: await this.catalogLots(n) };
      default:
        return { source: 'none', items: [] };
    }
  }

  private async popularSales(n: number): Promise<PlacementItem[]> {
    const rows = await this.q(
      `SELECT s.id, s.title, COALESCE(SUM(l.bid_count),0) AS bids
       FROM mazadtn.sales s JOIN mazadtn.lots l ON l.sale_id = s.id
       WHERE s.deleted_at IS NULL AND s.status IN ('active','upcoming') AND l.deleted_at IS NULL
       GROUP BY s.id, s.title ORDER BY bids DESC LIMIT $1`, [n]);
    return rows.map((r) => ({ itemType: 'sale', id: r.id, title: r.title, reason: 'vente populaire' }));
  }

  private async recentSales(n: number): Promise<PlacementItem[]> {
    const rows = await this.q(
      `SELECT id, title FROM mazadtn.sales
       WHERE deleted_at IS NULL AND status IN ('active','upcoming')
       ORDER BY created_at DESC LIMIT $1`, [n]);
    return rows.map((r) => ({ itemType: 'sale', id: r.id, title: r.title, reason: 'vente récente' }));
  }

  private async endingSoonSales(n: number): Promise<PlacementItem[]> {
    const rows = await this.q(
      `SELECT id, title FROM mazadtn.sales
       WHERE deleted_at IS NULL AND status = 'active' AND ends_at IS NOT NULL
         AND ends_at > NOW() AND ends_at < NOW() + INTERVAL '72 hours'
       ORDER BY ends_at ASC LIMIT $1`, [n]);
    return rows.map((r) => ({ itemType: 'sale', id: r.id, title: r.title, reason: 'proche de la fin' }));
  }

  private async catalogLots(n: number): Promise<PlacementItem[]> {
    const rows = await this.q(
      `SELECT id, title FROM mazadtn.lots
       WHERE deleted_at IS NULL AND status IN ('active','upcoming') AND (ends_at IS NULL OR ends_at > NOW())
       ORDER BY (COALESCE(bid_count,0)*2 + COALESCE(view_count,0)/10) DESC, created_at DESC LIMIT $1`, [n]);
    return rows.map((r) => ({ itemType: 'lot', id: r.id, title: r.title, reason: 'lot actif populaire' }));
  }
}
