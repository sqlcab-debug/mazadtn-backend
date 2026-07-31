import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SecurityModule } from '../security/security.module';
import { BankingConfiguration } from './entities/banking-configuration.entity';
import { BankingConfigurationAudit } from './entities/banking-configuration-audit.entity';
import { PaymentBankingSnapshot } from './entities/payment-banking-snapshot.entity';
import { BankingNotificationOutbox } from './entities/banking-notification-outbox.entity';
import { BankingConfigService } from './banking-config.service';
import { BankingConfigurationService } from './banking-configuration.service';
import { BankingCenterEnabledGuard } from './banking-center-enabled.guard';
import { BankingConfigurationAdminController } from './banking-configuration.admin.controller';

/**
 * BANKING CONFIGURATION CENTER — module additif. N'altère aucun module existant.
 * Exporte le service pour que PaymentsModule/EmailModule puissent créer le snapshot
 * et enrichir l'e-mail gagnant (gaté par les feature flags).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([BankingConfiguration, BankingConfigurationAudit, PaymentBankingSnapshot, BankingNotificationOutbox]),
    SecurityModule, // fournit RolesGuard + MfaEnforcementGuard (MfaService) pour le controller admin
  ],
  controllers: [BankingConfigurationAdminController],
  providers: [BankingConfigService, BankingConfigurationService, BankingCenterEnabledGuard],
  exports: [BankingConfigService, BankingConfigurationService],
})
export class BankingConfigurationModule {}
