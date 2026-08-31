import { Module } from '@nestjs/common';
import { DecisionEngineService } from './decision-engine.service';
import { DecisionEngineController } from './decision-engine.controller';
import { GrowthFoundationsModule } from '../growth-foundations/growth-foundations.module';
import { SecurityModule } from '../security/security.module';
import { CampaignManagerModule } from '../campaign-manager/campaign-manager.module';

/**
 * DecisionEngineModule — Phase 3. Réutilise GrowthConfig (flags), event bus, RBAC,
 * marketing-readiness (Phase 1), attribution (Phase 0.5) et CampaignManager (DRAFT only).
 * Additif, gated OFF/SHADOW, recommandation uniquement, aucune action/dépense.
 */
@Module({
  imports: [GrowthFoundationsModule, SecurityModule, CampaignManagerModule],
  controllers: [DecisionEngineController],
  providers: [DecisionEngineService],
  exports: [DecisionEngineService],
})
export class DecisionEngineModule {}
