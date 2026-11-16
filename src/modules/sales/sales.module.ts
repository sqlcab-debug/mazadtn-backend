import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { getJwtSecret } from '../../config/security.config';
import { Sale } from './entities/sale.entity';
import { Lot } from '../lots/entities/lot.entity';
import { SalesController } from './sales.controller';
import { SalesService } from './sales.service';
import { VersioningModule } from '../versioning/versioning.module';
import { PricingModule } from '../pricing/pricing.module';
import { FinancialSettlementModule } from '../financial-settlement/financial-settlement.module';
import { LegalDocumentsModule } from '../legal-documents/legal-documents.module';
import { ContentTranslationModule } from '../content-translation/content-translation.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Sale, Lot]),
    ContentTranslationModule, // PHASE 8B-2 : traçabilité atomique des traductions
    // Détail de vente @Public : décodage best-effort du JWT porteur pour le
    // scoping superviseur (même secret que l'auth).
    JwtModule.register({ secret: getJwtSecret() }),
    VersioningModule, // PHASE 3D : snapshots à create + supervisorPublish
    PricingModule, // Sprint A : CommissionEngineService (snapshot publication)
    FinancialSettlementModule, // F0.1 : capture/verrou des termes financiers (gaté OFF)
    LegalDocumentsModule, // FLOW_B : PV automatique à la soumission huissier (fire-and-forget)
  ],
  controllers: [SalesController],
  providers: [SalesService],
  exports: [SalesService],
})
export class SalesModule {}