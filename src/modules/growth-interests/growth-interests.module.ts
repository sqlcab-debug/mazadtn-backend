import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { SecurityModule } from '../security/security.module';
import { GrowthFoundationsModule } from '../growth-foundations/growth-foundations.module';
import { GrowthEngineModule } from '../growth-engine/growth-engine.module';
import { WeightsService } from './weights.service';
import { InterestDecayService } from './engine/interest-decay.service';
import { InterestSignalService } from './engine/interest-signal.service';
import { SegmentEnrichmentService } from './engine/segment-enrichment.service';
import { InterestScoreService } from './engine/interest-score.service';
import { InterestsShadowListener } from './listener/interests-shadow.listener';
import { InterestsCron } from './interests.cron';
import { InterestsDashboardService } from './dashboard/interests-dashboard.service';
import { InterestsUserController } from './interests-user.controller';
import { InterestsAdminController } from './interests-admin.controller';

/**
 * GrowthInterestsModule — Interest Graph Engine (Sprint G1.2A).
 *
 * SOURCE UNIQUE DE VÉRITÉ des centres d'intérêt utilisateurs, 100 % PASSIVE (SHADOW).
 * Calcule des profils d'intérêt dynamiques (scores 0→100 par catégorie/ville/vendeur/
 * budget/type de vente/comportement) avec décroissance temporelle, en arrière-plan.
 * 100 % ADDITIF, gaté `growth.enabled` + `growth.interests.enabled` (OFF par défaut),
 * monitor-only, AUCUN appel externe, AUCUNE IA générative, AUCUNE modification métier.
 * Alimenté UNIQUEMENT par les événements G1.0 (4ᵉ écouteur du bus neutre). Le métier
 * n'importe RIEN d'ici. Poids configurables (growth_interest_weights, jamais codés en dur).
 * Persistance growth_interest_* (raw SQL) + enrichissement des segments G0.3.
 */
@Module({
  imports: [ConfigModule, GrowthFoundationsModule, GrowthEngineModule, SecurityModule],
  controllers: [InterestsUserController, InterestsAdminController],
  providers: [
    WeightsService,
    InterestDecayService,
    InterestSignalService,
    SegmentEnrichmentService,
    InterestScoreService,
    InterestsShadowListener,
    InterestsCron,
    InterestsDashboardService,
  ],
})
export class GrowthInterestsModule {}
