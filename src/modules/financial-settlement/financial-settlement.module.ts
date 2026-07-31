import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FinancialSettlement } from './entities/financial-settlement.entity';
import { SaleFinancialTerms } from './entities/sale-financial-terms.entity';
import { FinancialSettlementAudit } from './entities/financial-settlement-audit.entity';
import { LotFinancialSnapshot } from './entities/lot-financial-snapshot.entity';
import { FinancialSettlementConfigService } from './financial-settlement-config.service';
import { FinancialSettlementService } from './financial-settlement.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      FinancialSettlement,
      SaleFinancialTerms,
      FinancialSettlementAudit,
      LotFinancialSnapshot,
    ]),
  ],
  providers: [FinancialSettlementConfigService, FinancialSettlementService],
  exports: [FinancialSettlementConfigService, FinancialSettlementService],
})
export class FinancialSettlementModule {}
