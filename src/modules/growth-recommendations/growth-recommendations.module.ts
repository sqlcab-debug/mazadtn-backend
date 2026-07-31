import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { SecurityModule } from '../security/security.module';
import { GrowthFoundationsModule } from '../growth-foundations/growth-foundations.module';
import { GrowthEngineModule } from '../growth-engine/growth-engine.module';
import { RecommendationWeightsService } from './weights.service';
import { HeuristicScorer } from './scoring/heuristic-scorer.service';
import { RECOMMENDATION_SCORER } from './scoring/recommendation-scorer.interface';
import { RecommendationCacheService } from './engine/recommendation-cache.service';
import { RecommendationService } from './engine/recommendation.service';
import { RecommendationsDashboardService } from './dashboard/recommendations-dashboard.service';
import { RecommendationsUserController } from './recommendations-user.controller';
import { RecommendationsAdminController } from './recommendations-admin.controller';

/**
 * GrowthRecommendationsModule — Recommendation Core (Sprint G1.2B).
 *
 * SEULE source officielle des recommandations. 100 % PASSIF (SHADOW), gaté
 * `growth.enabled` + `growth.recommendations.enabled` (OFF par défaut). Répond « quels
 * sont les meilleurs objets pour cet utilisateur ? » à partir de l'Interest Graph (G1.2A),
 * des segments (G0.3) et du catalogue (lecture seule). Découplé (le métier n'importe rien),
 * reproductible, EXPLICABLE (somme pondérée), auditable, cache TTL. AUCUNE IA générative,
 * AUCUN appel externe, AUCUN impact métier.
 *
 * EXTENSIBILITÉ : le scorer est fourni via le token `RECOMMENDATION_SCORER` (→ `HeuristicScorer`
 * par défaut). Un futur scorer IA/ML implémentera la même interface et remplacera ce binding
 * SANS casser l'API ni les consommateurs.
 */
@Module({
  imports: [ConfigModule, GrowthFoundationsModule, GrowthEngineModule, SecurityModule],
  controllers: [RecommendationsUserController, RecommendationsAdminController],
  providers: [
    RecommendationWeightsService,
    HeuristicScorer,
    { provide: RECOMMENDATION_SCORER, useExisting: HeuristicScorer },
    RecommendationCacheService,
    RecommendationService,
    RecommendationsDashboardService,
  ],
  exports: [RecommendationService], // G1.3 — consommé en shadow par l'activation
})
export class GrowthRecommendationsModule {}
