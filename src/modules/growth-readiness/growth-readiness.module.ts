import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { SecurityModule } from '../security/security.module';
import { GrowthFoundationsModule } from '../growth-foundations/growth-foundations.module';
import { GrowthEngineModule } from '../growth-engine/growth-engine.module';
import { GrowthRecommendationsModule } from '../growth-recommendations/growth-recommendations.module';
import { GrowthExperimentsModule } from '../growth-experiments/growth-experiments.module';
import { GrowthPlacementsModule } from '../growth-placements/growth-placements.module';
import { CanaryPolicyService } from './canary-policy.service';
import { PipelineValidationService } from './pipeline-validation.service';
import { ReadinessService } from './readiness.service';
import { RollbackDrillService } from './rollback-drill.service';
import { OperationsService } from './operations.service';
import { ReadinessAdminController } from './readiness-admin.controller';

/**
 * GrowthReadinessModule — Canary Validation & Production Readiness (Sprint G2.3).
 *
 * Sprint de VALIDATION : aucune nouvelle feature métier, aucune activation en production.
 * Fournit : whitelist testeurs internes (via GrowthConfigService), canary policy, validation
 * de pipeline, rapport de Production Readiness + checklist Go/No-Go, rollback drill isolé.
 * 100 % ADDITIF, lecture seule (sauf drill sur expérience isolée). Réutilise PlacementService,
 * FeatureDecisionService, RecommendationService, GrowthGovernanceService.
 */
@Module({
  imports: [
    ConfigModule,
    GrowthFoundationsModule,
    GrowthEngineModule,
    GrowthRecommendationsModule,
    GrowthExperimentsModule,
    GrowthPlacementsModule,
    SecurityModule,
  ],
  controllers: [ReadinessAdminController],
  providers: [CanaryPolicyService, PipelineValidationService, ReadinessService, RollbackDrillService, OperationsService],
})
export class GrowthReadinessModule {}
