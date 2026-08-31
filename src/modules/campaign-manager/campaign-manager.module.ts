import { Module } from '@nestjs/common';
import { CampaignManagerService } from './campaign-manager.service';
import { CampaignManagerController } from './campaign-manager.controller';
import { GrowthFoundationsModule } from '../growth-foundations/growth-foundations.module';
import { SecurityModule } from '../security/security.module';

/**
 * CampaignManagerModule — Phase 2. Réutilise GrowthConfigService (flags), event bus,
 * RBAC (SecurityModule), les drafts Phase 1 (APPROVED) et l'attribution Phase 0.5.
 * Additif, gated OFF, DRY-RUN only, aucune publication/dépense.
 */
@Module({
  imports: [GrowthFoundationsModule, SecurityModule],
  controllers: [CampaignManagerController],
  providers: [CampaignManagerService],
  exports: [CampaignManagerService],
})
export class CampaignManagerModule {}
