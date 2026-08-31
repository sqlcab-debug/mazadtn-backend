import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { SettingsModule } from '../settings/settings.module';
import { SecurityModule } from '../security/security.module';
import { GrowthFoundationsModule } from '../growth-foundations/growth-foundations.module';
import { GrowthRegistryService } from './registry/growth-registry.service';
import { ConsentService } from './consent/consent.service';
import { SegmentationService } from './segmentation/segmentation.service';
import { CampaignsService } from './campaigns/campaigns.service';
import { TrackingService } from './tracking/tracking.service';
import { ProductFeedService } from './product-feed/product-feed.service';
import { DashboardService } from './dashboard/dashboard.service';
import { GrowthGovernanceService } from './governance/growth-governance.service';
import { GrowthWiringService } from './wiring/growth-wiring.service';
import { AttributionService } from './attribution/attribution.service';
import { AttributionConversionListener } from './attribution/attribution-conversion.listener';
import { GrowthUserController } from './growth-user.controller';
import { GrowthEngineAdminController } from './growth-engine-admin.controller';

/**
 * GrowthEngineModule — cœur du Growth Engine (Sprint G0.3).
 *
 * 100 % ADDITIF, tout OFF par défaut, monitor-only / shadow, **aucun appel externe**.
 * Réutilise les fondations G0.2 (`GrowthConfigService` = feature flags). Persistance
 * en tables `growth_*` (raw SQL, aucune FK dure). Le métier n'importe RIEN d'ici.
 * Sécurité : ADMIN/SUPER_ADMIN + MFA sur mutations + audit + Kill Switch.
 */
@Module({
  imports: [ConfigModule, SettingsModule, SecurityModule, GrowthFoundationsModule],
  controllers: [GrowthUserController, GrowthEngineAdminController],
  providers: [
    GrowthRegistryService,
    ConsentService,
    SegmentationService,
    CampaignsService,
    TrackingService,
    ProductFeedService,
    DashboardService,
    GrowthGovernanceService,
    GrowthWiringService,
    AttributionService,
    AttributionConversionListener,
  ],
  exports: [ConsentService, GrowthGovernanceService, AttributionService],
})
export class GrowthEngineModule {}
