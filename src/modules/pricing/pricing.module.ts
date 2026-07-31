import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PricingRule } from './entities/pricing-rule.entity';
import { LotPricingSnapshot } from './entities/lot-pricing-snapshot.entity';
import { PricingAuditLog } from './entities/pricing-audit-log.entity';
import { CommissionSnapshot } from './entities/commission-snapshot.entity';
import { CommissionAuditTrail } from './entities/commission-audit-trail.entity';
import { CommissionOverrideAudit } from './entities/commission-override-audit.entity';
import { CommissionCategoryMapping } from './entities/commission-category-mapping.entity';
import { Lot } from '../lots/entities/lot.entity';
import { PricingLockService } from './pricing-lock.service';
import { CommissionConfigService } from './commission-config.service';
import { CommissionEngineService } from './commission-engine.service';
import { PricingMigrationService } from './pricing-migration.service';
import { PricingContextLoader } from './pricing-context-loader.service';
import { CommissionRuleCache } from './commission-rule-cache.service';
import { PricingDiagnosticsService } from './pricing-diagnostics.service';
import { PricingController } from './pricing.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      PricingRule,
      LotPricingSnapshot,
      PricingAuditLog,
      // Sprint A — moteur de commissions V2 (additif)
      CommissionSnapshot,
      CommissionAuditTrail,
      CommissionOverrideAudit,
      CommissionCategoryMapping,
      Lot,
    ]),
  ],
  controllers: [PricingController],
  providers: [
    PricingLockService,
    CommissionConfigService,
    PricingContextLoader,
    CommissionRuleCache,
    CommissionEngineService,
    PricingMigrationService,
    PricingDiagnosticsService,
  ],
  exports: [
    PricingLockService,
    CommissionConfigService,
    PricingContextLoader,
    CommissionRuleCache,
    CommissionEngineService,
    PricingMigrationService,
    PricingDiagnosticsService,
  ],
})
export class PricingModule {}
