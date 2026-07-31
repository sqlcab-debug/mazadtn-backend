import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GrowthConfigService } from '../../growth-foundations/config/growth-config.service';
import { RecommendationWeightsService } from '../weights.service';
import { RecommendationCacheService } from './recommendation-cache.service';
import { RECOMMENDATION_SCORER } from '../scoring/recommendation-scorer.interface';
import type {
  LotCandidate,
  RecommendationScorer,
  ScoredRecommendation,
  ScorerParams,
  UserContext,
} from '../scoring/recommendation-scorer.interface';
import { RecoScope } from '../growth-recommendations.constants';

/**
 * RecommendationService — orchestrateur (SHADOW). Répond à « quels sont les meilleurs
 * objets pour cet utilisateur ? » à partir de l'Interest Graph + catalogue + popularité.
 *
 * Découplé (aucun couplage métier), asynchrone (jamais sur le chemin métier), reproductible
 * (scoring déterministe), explicable (chaque item porte son détail), auditable, gaté OFF.
 * Le scorer est injecté via `RECOMMENDATION_SCORER` → remplaçable par un modèle ML sans
 * casser l'API. Ne lève jamais.
 */
@Injectable()
export class RecommendationService {
  private readonly logger = new Logger('Recommendation');
  private readonly stats = { computes: 0, cacheHits: 0, errors: 0, lastComputeMs: 0 };

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly weights: RecommendationWeightsService,
    private readonly cache: RecommendationCacheService,
    @Inject(RECOMMENDATION_SCORER) private readonly scorer: RecommendationScorer,
  ) {}

  getStats() {
    return { ...this.stats, strategy: this.scorer.name, cache: this.cache.getStats() };
  }

  /** Réponse principale : recommandations pour un utilisateur (lots ou ventes). */
  async recommend(
    userId: string,
    scope: RecoScope = RecoScope.LOTS,
    opts: { force?: boolean } = {},
  ): Promise<any> {
    if (!userId) return { disabled: false, scope, items: [] };
    // Gate : moteur OFF → réponse vide (aucun calcul).
    if (!(await this.config.isEnabled()) || !(await this.config.isRecommendationsEnabled())) {
      return { disabled: true, scope, items: [] };
    }

    // Cache.
    if (!opts.force) {
      const cached = await this.cache.get(userId, scope);
      if (cached) {
        this.stats.cacheHits++;
        return { ...cached.payload, fromCache: true, computedAt: cached.computedAt };
      }
    }

    try {
      const t0 = this.nowMs();
      const params = await this.weights.params();
      const ctx = await this.loadUserContext(userId);
      const candidates = await this.loadCandidates(params.candidatesMax);
      const scorerParams: ScorerParams = {
        weights: params.weights,
        recencyTauDays: params.recencyTauDays,
        saleFreshnessTauDays: params.saleFreshnessTauDays,
        popularityNorm: params.popularityNorm,
        nowMs: t0,
      };

      const scored = candidates
        .map((lot) => this.scorer.score(lot, ctx, scorerParams))
        .sort((a, b) => b.score - a.score);

      const items = scope === RecoScope.SALES
        ? this.aggregateBySale(scored, params.resultsMax)
        : scored.slice(0, params.resultsMax);

      const computeMs = this.nowMs() - t0;
      this.stats.computes++;
      this.stats.lastComputeMs = computeMs;

      const payload = {
        scope, strategy: this.scorer.name, count: items.length,
        items, generatedAt: new Date(t0).toISOString(), computeMs,
      };

      await this.persist(userId, scope, scored.slice(0, params.resultsMax), computeMs);
      await this.cache.set(userId, scope, payload, params.ttlSeconds);
      return { ...payload, fromCache: false };
    } catch (e: any) {
      this.stats.errors++;
      this.logger.warn(`recommend(${userId}/${scope}) échec (non bloquant): ${e?.message}`);
      return { disabled: false, scope, items: [], error: true };
    }
  }

  /**
   * Recommandations ANONYMES (visiteur sans profil) — fallback froid : le contexte
   * d'intérêt est vide, donc le score est piloté par popularité/récence/disponibilité.
   * Reproductible et explicable. SHADOW : ne persiste rien, ne met pas en cache par user.
   */
  async recommendAnonymous(scope: RecoScope = RecoScope.LOTS): Promise<any> {
    if (!(await this.config.isEnabled()) || !(await this.config.isRecommendationsEnabled())) {
      return { disabled: true, scope, items: [] };
    }
    try {
      const t0 = this.nowMs();
      const params = await this.weights.params();
      const candidates = await this.loadCandidates(params.candidatesMax);
      const ctx: UserContext = {
        userId: '__anon__', categoryScores: {}, sellerScores: {}, regionScores: {}, priceScores: {},
        activityLevel: 'dormant', segments: [],
      };
      const scorerParams: ScorerParams = {
        weights: params.weights, recencyTauDays: params.recencyTauDays,
        saleFreshnessTauDays: params.saleFreshnessTauDays, popularityNorm: params.popularityNorm, nowMs: t0,
      };
      const scored = candidates.map((lot) => this.scorer.score(lot, ctx, scorerParams)).sort((a, b) => b.score - a.score);
      const items = scope === RecoScope.SALES ? this.aggregateBySale(scored, params.resultsMax) : scored.slice(0, params.resultsMax);
      return { scope, strategy: this.scorer.name, anonymous: true, count: items.length, items, computeMs: this.nowMs() - t0 };
    } catch (e: any) {
      this.stats.errors++;
      this.logger.warn(`recommendAnonymous(${scope}) échec (non bloquant): ${e?.message}`);
      return { disabled: false, scope, items: [], error: true };
    }
  }

  /** Agrège les lots scorés par vente (meilleur lot par vente). */
  private aggregateBySale(scored: ScoredRecommendation[], max: number) {
    const bySale = new Map<string, { saleId: string; score: number; lots: number; topLot: string }>();
    for (const s of scored) {
      if (!s.saleId) continue;
      const cur = bySale.get(s.saleId);
      if (!cur) bySale.set(s.saleId, { saleId: s.saleId, score: s.score, lots: 1, topLot: s.lotId });
      else { cur.lots++; if (s.score > cur.score) { cur.score = s.score; cur.topLot = s.lotId; } }
    }
    return Array.from(bySale.values()).sort((a, b) => b.score - a.score).slice(0, max);
  }

  /** Contexte d'intérêt de l'utilisateur (Interest Graph + profil + segments). */
  private async loadUserContext(userId: string): Promise<UserContext> {
    const ctx: UserContext = {
      userId, categoryScores: {}, sellerScores: {}, regionScores: {}, priceScores: {},
      activityLevel: 'dormant', segments: [],
    };
    try {
      const scores = await this.ds.query(
        `SELECT dimension, key, score_0_100 FROM mazadtn.growth_interest_scores WHERE user_id=$1`,
        [userId],
      );
      for (const r of scores ?? []) {
        const v = Number(r.score_0_100);
        if (r.dimension === 'category') ctx.categoryScores[r.key] = v;
        else if (r.dimension === 'seller') ctx.sellerScores[r.key] = v;
        else if (r.dimension === 'region') ctx.regionScores[r.key] = v;
        else if (r.dimension === 'price_band') ctx.priceScores[r.key] = v;
      }
      const prof = await this.ds.query(
        `SELECT activity_level FROM mazadtn.growth_interest_profiles WHERE user_id=$1`, [userId],
      );
      if (prof?.[0]?.activity_level) ctx.activityLevel = prof[0].activity_level;
      const segs = await this.ds.query(
        `SELECT DISTINCT segment_key FROM mazadtn.growth_user_segments WHERE user_id=$1 AND segment_key LIKE 'interest.%'`,
        [userId],
      );
      ctx.segments = (segs ?? []).map((s: any) => s.segment_key);
    } catch {
      /* contexte vide = cold start, jamais bloquant */
    }
    return ctx;
  }

  /** Lots candidats (actifs / à venir), lecture seule. */
  private async loadCandidates(max: number): Promise<LotCandidate[]> {
    try {
      const rows = await this.ds.query(
        `SELECT l.id, l.sale_id, l.category_id, l.seller_id, l.location_governorate, l.location_city,
                l.current_price, l.starting_price, l.status, l.bid_count, l.view_count,
                l.created_at, l.ends_at, s.starts_at AS sale_starts_at, c.name_fr AS category_name
         FROM mazadtn.lots l
         LEFT JOIN mazadtn.sales s ON s.id = l.sale_id
         LEFT JOIN mazadtn.categories c ON c.id = l.category_id
         WHERE l.deleted_at IS NULL AND l.status IN ('active','upcoming')
           AND (l.ends_at IS NULL OR l.ends_at > NOW())
         ORDER BY l.created_at DESC LIMIT $1`,
        [Math.min(max, 1000)],
      );
      return (rows ?? []).map((r: any): LotCandidate => ({
        lotId: r.id,
        saleId: r.sale_id ?? null,
        categoryId: r.category_id ?? null,
        categoryName: r.category_name ?? null,
        sellerId: r.seller_id ?? null,
        region: r.location_governorate ?? null,
        city: r.location_city ?? null,
        price: r.current_price != null ? Number(r.current_price) : r.starting_price != null ? Number(r.starting_price) : null,
        status: r.status ?? null,
        bidCount: Number(r.bid_count ?? 0),
        viewCount: Number(r.view_count ?? 0),
        lotCreatedAtMs: r.created_at ? new Date(r.created_at).getTime() : null,
        saleStartsAtMs: r.sale_starts_at ? new Date(r.sale_starts_at).getTime() : null,
        endsAtMs: r.ends_at ? new Date(r.ends_at).getTime() : null,
      }));
    } catch {
      return [];
    }
  }

  /** Persiste les scores + profil + historique (SHADOW). */
  private async persist(userId: string, scope: string, items: ScoredRecommendation[], computeMs: number): Promise<void> {
    try {
      await this.ds.query(`DELETE FROM mazadtn.growth_recommendation_scores WHERE user_id=$1`, [userId]);
      for (const it of items) {
        await this.ds.query(
          `INSERT INTO mazadtn.growth_recommendation_scores (user_id, lot_id, sale_id, score, explanation, scope)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (user_id, lot_id) DO UPDATE SET score=$4, explanation=$5, scope=$6, computed_at=NOW()`,
          [userId, it.lotId, it.saleId, it.score, JSON.stringify(it.explanation), scope],
        );
      }
      const avg = items.length ? Math.round(items.reduce((s, i) => s + i.score, 0) / items.length) : 0;
      await this.ds.query(
        `INSERT INTO mazadtn.growth_recommendation_profiles (user_id, last_scope, result_count, avg_score, last_compute_ms, computed_at)
         VALUES ($1,$2,$3,$4,$5,NOW())
         ON CONFLICT (user_id) DO UPDATE SET last_scope=$2, result_count=$3, avg_score=$4, last_compute_ms=$5, computed_at=NOW(), updated_at=NOW()`,
        [userId, scope, items.length, avg, computeMs],
      );
      await this.ds.query(
        `INSERT INTO mazadtn.growth_recommendation_history (user_id, scope, result_count, top_score, compute_ms, reason)
         VALUES ($1,$2,$3,$4,$5,'compute')`,
        [userId, scope, items.length, items[0]?.score ?? 0, computeMs],
      );
      await this.ds.query(
        `INSERT INTO mazadtn.growth_recommendation_audit (action, actor_id, target, details)
         VALUES ('recommend_computed', $1, $1, $2)`,
        [userId, JSON.stringify({ scope, count: items.length, computeMs, strategy: this.scorer.name })],
      );
    } catch (e: any) {
      this.logger.warn(`persist(${userId}) échec (non bloquant): ${e?.message}`);
    }
  }

  /** Recalcul global borné (admin) : force le recalcul des utilisateurs ayant un profil d'intérêt. */
  async recalculate(limit = 500): Promise<{ users: number }> {
    let n = 0;
    try {
      const users = await this.ds.query(
        `SELECT user_id FROM mazadtn.growth_interest_profiles ORDER BY computed_at DESC NULLS LAST LIMIT $1`,
        [Math.min(limit, 5000)],
      );
      for (const u of users ?? []) {
        await this.cache.invalidate(u.user_id);
        await this.recommend(u.user_id, RecoScope.LOTS, { force: true });
        n++;
      }
    } catch (e: any) {
      this.logger.warn(`recalculate échec (non bloquant): ${e?.message}`);
    }
    return { users: n };
  }

  /**
   * Replay (reproductibilité) : recalcule de façon déterministe et écrit un snapshot.
   * Compare au dernier résultat pour prouver la reproductibilité.
   */
  async replay(userId: string, scope: RecoScope = RecoScope.LOTS): Promise<any> {
    const first = await this.recommend(userId, scope, { force: true });
    const second = await this.recommend(userId, scope, { force: true });
    const reproducible =
      JSON.stringify((first.items ?? []).map((i: any) => [i.lotId ?? i.saleId, i.score])) ===
      JSON.stringify((second.items ?? []).map((i: any) => [i.lotId ?? i.saleId, i.score]));
    try {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_recommendation_snapshots (user_id, scope, payload, reason)
         VALUES ($1,$2,$3,'replay')`,
        [userId, scope, JSON.stringify(second)],
      );
    } catch { /* non bloquant */ }
    return { userId, scope, reproducible, count: second.items?.length ?? 0 };
  }

  private nowMs(): number {
    return Date.now();
  }
}
