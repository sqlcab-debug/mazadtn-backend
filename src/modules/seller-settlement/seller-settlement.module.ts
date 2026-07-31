import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FinancialSettlement } from '../financial-settlement/entities/financial-settlement.entity';
import { FinancialSettlementModule } from '../financial-settlement/financial-settlement.module';
import { SecurityModule } from '../security/security.module';
import { SellerSettlementDocument } from './entities/seller-settlement-document.entity';
import { SellerSettlementAudit } from './entities/seller-settlement-audit.entity';
import { SellerSettlementService } from './seller-settlement.service';
import { SellerSettlementController } from './seller-settlement.controller';

/**
 * F0.3 — Module État de règlement vendeur.
 * Lecture des financial_settlements (gaté) + signature Ed25519 (SecurityModule).
 * 100 % additif ; aucune activation par défaut (FINANCIAL_SETTLEMENT_ENGINE_ENABLED=false).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      SellerSettlementDocument,
      SellerSettlementAudit,
      FinancialSettlement,
    ]),
    FinancialSettlementModule, // config (gating) + settlement
    SecurityModule, // CryptoSignatureService (Ed25519)
  ],
  controllers: [SellerSettlementController],
  providers: [SellerSettlementService],
  exports: [SellerSettlementService],
})
export class SellerSettlementModule {}
