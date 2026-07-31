import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from '../../config/security.config';
import { SecurityModule } from '../security/security.module';
import { GrowthFoundationsModule } from '../growth-foundations/growth-foundations.module';
import { GrowthEngineModule } from '../growth-engine/growth-engine.module';
import { GrowthRecommendationsModule } from '../growth-recommendations/growth-recommendations.module';
import { GrowthExperimentsModule } from '../growth-experiments/growth-experiments.module';
import { PlacementFallbackService } from './engine/placement-fallback.service';
import { PlacementService } from './engine/placement.service';
import { PlacementTelemetryService } from './engine/placement-telemetry.service';
import { PlacementsDashboardService } from './dashboard/placements-dashboard.service';
import { PlacementsUserController } from './placements-user.controller';
import { PlacementsAdminController } from './placements-admin.controller';

/**
 * GrowthPlacementsModule — Placement Engine (Sprint G2.1).
 *
 * SEULE couche autorisée à décider OÙ/QUOI/COMBIEN afficher. 100 % ADDITIF, gaté
 * `growth.enabled` + `growth.placements.enabled` (OFF par défaut), SHADOW. AUCUN changement
 * visible tant que le rollout (feature flag) est OFF. Intègre `FeatureDecisionService`
 * (G1.4A), `RecommendationService` (G1.2B) et l'Interest Graph (via reco). AUCUN appel
 * externe, AUCUNE modif métier. Ne connaît pas React.
 *
 * EXPORTE `PlacementService` → aucun écran/consommateur ne devra appeler le Recommendation
 * Core directement ; tout affichage passe par ce moteur.
 */
@Module({
  imports: [
    ConfigModule,
    JwtModule.register({ secret: getJwtSecret() }),
    GrowthFoundationsModule,
    GrowthEngineModule,
    GrowthRecommendationsModule,
    GrowthExperimentsModule,
    SecurityModule,
  ],
  controllers: [PlacementsUserController, PlacementsAdminController],
  providers: [PlacementFallbackService, PlacementService, PlacementTelemetryService, PlacementsDashboardService],
  exports: [PlacementService],
})
export class GrowthPlacementsModule {}
