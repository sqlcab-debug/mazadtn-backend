import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from '../../config/security.config';
import { SecurityModule } from '../security/security.module';
import { GrowthFoundationsModule } from '../growth-foundations/growth-foundations.module';
import { GrowthEngineModule } from '../growth-engine/growth-engine.module';
import { GrowthRecommendationsModule } from '../growth-recommendations/growth-recommendations.module';
import { ExposureLogService } from './exposure-log.service';
import { FallbackService } from './fallback.service';
import { AlertsShadowConsumerService } from './alerts-shadow-consumer.service';
import { RecommendationHomepageShadowService } from './homepage-shadow.service';
import { FeedbackService } from './feedback.service';
import { QualityMetricsService } from './quality-metrics.service';
import { ActivationDashboardService } from './activation-dashboard.service';
import { ActivationUserController } from './activation-user.controller';
import { ActivationAdminController } from './activation-admin.controller';

/**
 * GrowthRecommendationsActivationModule — activation SHADOW des consommateurs (Sprint G1.3).
 *
 * Branche Smart Alerts + Homepage sur le Recommendation Core (G1.2B), 100 % SHADOW,
 * TOUT OFF par défaut. AUCUN envoi, AUCUN appel externe, AUCUN affichage forcé, AUCUN
 * impact métier. Trace « ce que le moteur aurait recommandé » (expositions/décisions),
 * squelette de feedback, métriques qualité, dashboard admin. Découplé : Smart Alerts émet
 * un signal neutre (`growth.alert.matched`) que ce module écoute — les alertes n'importent
 * RIEN de la reco. Rollback immédiat par feature flag.
 */
@Module({
  imports: [
    ConfigModule,
    JwtModule.register({ secret: getJwtSecret() }), // décodage best-effort (homepage-shadow public)
    GrowthFoundationsModule,
    GrowthEngineModule,
    GrowthRecommendationsModule,
    SecurityModule,
  ],
  controllers: [ActivationUserController, ActivationAdminController],
  providers: [
    ExposureLogService,
    FallbackService,
    AlertsShadowConsumerService,
    RecommendationHomepageShadowService,
    FeedbackService,
    QualityMetricsService,
    ActivationDashboardService,
  ],
})
export class GrowthRecommendationsActivationModule {}
