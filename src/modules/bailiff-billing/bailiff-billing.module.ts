/**
 * BailiffBillingModule — Module Facturation Huissier (bailiff-billing).
 *
 * PHASE 3 : entités + configuration (feature flag). Les services métier,
 * controllers et hooks sont ajoutés dans les phases suivantes (4→9).
 *
 * Déploiement : nécessite un rebuild Docker (code compilé dans dist/).
 * Le schéma des tables bailiff_* est créé par MigrationsService au boot
 * (synchronize=false en production). Les entités ci-dessous sont descriptives.
 */
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { VersioningModule } from '../versioning/versioning.module';
import { SecurityModule } from '../security/security.module';

import { BailiffInvoice } from './entities/bailiff-invoice.entity';
import { BailiffPayment } from './entities/bailiff-payment.entity';
import { BailiffFeeRule } from './entities/bailiff-fee-rule.entity';
import { BailiffWallet } from './entities/bailiff-wallet.entity';
import { BailiffWalletTransaction } from './entities/bailiff-wallet-transaction.entity';

import { BillingConfigService } from './services/billing-config.service';
import { BillingFeeResolverService } from './services/billing-fee-resolver.service';
import { BillingWalletService } from './services/billing-wallet.service';
import { BillingPdfService } from './services/billing-pdf.service';
import { BillingService } from './services/billing.service';
import { BillingEnabledGuard, BillingExposedGuard } from './guards/billing-enabled.guard';
import { BailiffBillingController } from './controllers/bailiff-billing.controller';
import { AdminBillingController } from './controllers/admin-billing.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      BailiffInvoice,
      BailiffPayment,
      BailiffFeeRule,
      BailiffWallet,
      BailiffWalletTransaction,
    ]),
    VersioningModule, // ActivityLogChainService (audit hash-chain SHA-256)
    SecurityModule,   // RolesGuard + MfaEnforcementGuard pour les controllers
  ],
  controllers: [BailiffBillingController, AdminBillingController],
  providers: [
    BillingConfigService,
    BillingFeeResolverService,
    BillingWalletService,
    BillingPdfService,
    BillingService,
    BillingEnabledGuard,
    BillingExposedGuard,
  ],
  exports: [
    BillingConfigService,
    BillingFeeResolverService,
    BillingWalletService,
    BillingPdfService,
    BillingService,
    TypeOrmModule,
  ],
})
export class BailiffBillingModule {}
