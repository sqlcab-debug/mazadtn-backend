import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GrowthConfigService } from '../growth-foundations/config/growth-config.service';
import { RecommendationService } from '../growth-recommendations/engine/recommendation.service';
import { RecoScope } from '../growth-recommendations/growth-recommendations.constants';
import { FallbackService } from './fallback.service';
import { ExposureLogService } from './exposure-log.service';
import { ExposureContext, FallbackReason } from './activation.constants';

/**
 * RecommendationHomepageShadowService — consommateur Homepage EN SHADOW (Phase 5).
 *
 * Calcule : recommandations personnalisées (utilisateur connecté), fallback anonyme
 * (visiteur), top lots / top ventes pertinents. En G1.3 : NE change PAS l'UI publique,
 * N'impose AUCUN affichage — expose seulement une API shadow. Gaté (activation + homepage).
 * Journalise les expositions (si le flag exposure est ON). Ne lève jamais.
 */
@Injectable()
export class RecommendationHomepageShadowService {
  private readonly logger = new Logger('RecoHomepageShadow');
  private readonly stats = { personalized: 0, fallback: 0, anonymous: 0, skipped: 0, errors: 0 };

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly reco: RecommendationService,
    private readonly fallback: FallbackService,
    private readonly exposure: ExposureLogService,
  ) {}

  getStats() {
    return { ...this.stats };
  }

  private async gated(): Promise<boolean> {
    return (await this.config.isEnabled()) && (await this.config.isRecoActivationEnabled()) && (await this.config.isRecoHomepageEnabled());
  }

  private async hasInterestProfile(userId: string): Promise<boolean> {
    try {
      const r = await this.ds.query(
        `SELECT 1 FROM mazadtn.growth_interest_scores WHERE user_id=$1 LIMIT 1`, [userId],
      );
      return !!r?.length;
    } catch {
      return false;
    }
  }

  /** Recommandations Homepage shadow pour un utilisateur (ou anonyme si userId absent). */
  async forUser(userId: string | null, scope: RecoScope = RecoScope.LOTS): Promise<any> {
    try {
      if (!(await this.gated())) { this.stats.skipped++; return { disabled: true, items: [] }; }

      let result: any;
      let context: ExposureContext;
      if (!userId) {
        result = await this.fallback.compute(FallbackReason.ANONYMOUS, scope);
        context = ExposureContext.HOMEPAGE_ANON;
        this.stats.anonymous++;
      } else if (await this.hasInterestProfile(userId)) {
        result = await this.reco.recommend(userId, scope);
        result = { ...result, personalized: true, fallback: false };
        context = ExposureContext.HOMEPAGE_USER;
        this.stats.personalized++;
      } else {
        result = await this.fallback.compute(FallbackReason.NO_PROFILE, scope);
        context = ExposureContext.HOMEPAGE_USER;
        this.stats.fallback++;
      }

      // Journalisation des expositions (shadow, si activé).
      if (await this.config.isRecoExposureEnabled()) {
        const items: any[] = result.items ?? [];
        await this.exposure.writeExposures(
          items.slice(0, 20).map((it, i) => ({
            userId: userId ?? null,
            context,
            lotId: it.lotId ?? null,
            saleId: it.saleId ?? null,
            score: it.score ?? 0,
            rank: i + 1,
            explanation: it.explanation ?? [],
            source: 'homepage_shadow',
          })),
        );
      }

      return { context, shadow: true, ...result };
    } catch (e: any) {
      this.stats.errors++;
      this.logger.warn(`forUser(${userId}) échec (non bloquant): ${e?.message}`);
      return { disabled: false, items: [], error: true };
    }
  }
}
