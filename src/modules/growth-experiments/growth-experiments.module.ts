import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from '../../config/security.config';
import { SecurityModule } from '../security/security.module';
import { GrowthFoundationsModule } from '../growth-foundations/growth-foundations.module';
import { GrowthEngineModule } from '../growth-engine/growth-engine.module';
import { TrafficSplitterService } from './engine/traffic-splitter.service';
import { AudienceService } from './engine/audience.service';
import { ExperimentStateService } from './engine/experiment-state.service';
import { FeatureDecisionService } from './engine/feature-decision.service';
import { ExperimentService } from './engine/experiment.service';
import { ExperimentMetricsService } from './metrics/experiment-metrics.service';
import { GuardrailsService } from './guardrails/guardrails.service';
import { ExperimentsDashboardService } from './dashboard/experiments-dashboard.service';
import { ExperimentsCron } from './experiments.cron';
import { ExperimentsAdminController } from './experiments-admin.controller';
import { FeatureUserController } from './feature-user.controller';

/**
 * GrowthExperimentsModule — Experimentation & Feature Management Platform (Sprint G1.4A).
 *
 * COUCHE OFFICIELLE d'activation progressive : A/B testing, rollout, canary, kill-switch,
 * rollback automatique, ciblage d'audience, métriques, guard rails. 100 % ADDITIF, gaté
 * `growth.enabled` + `growth.experiments.enabled` (OFF par défaut). AUCUNE expérimentation
 * active, AUCUN changement visible, AUCUN appel externe, AUCUNE modif métier. Décisions
 * DÉTERMINISTES et AUDITABLES. Ne modifie aucun moteur existant.
 *
 * EXPORTE `FeatureDecisionService` → tout futur consommateur (Homepage, Reco, SEO, CRM,
 * Emails, Product Feed) demandera « is feature enabled for this user? » SANS connaître
 * l'expérimentation.
 */
@Module({
  imports: [
    ConfigModule,
    JwtModule.register({ secret: getJwtSecret() }),
    GrowthFoundationsModule,
    GrowthEngineModule,
    SecurityModule,
  ],
  controllers: [ExperimentsAdminController, FeatureUserController],
  providers: [
    TrafficSplitterService,
    AudienceService,
    ExperimentStateService,
    FeatureDecisionService,
    ExperimentService,
    ExperimentMetricsService,
    GuardrailsService,
    ExperimentsDashboardService,
    ExperimentsCron,
  ],
  exports: [FeatureDecisionService], // contrat consommateurs (Phase 10)
})
export class GrowthExperimentsModule {}
