import { Module } from '@nestjs/common';
import { SalesCron } from './sales.cron';
import { EmailModule } from '../email/email.module';
import { UserAlertsModule } from '../user-alerts/user-alerts.module';
import { BidsModule } from '../bids/bids.module';
import { PaymentsModule } from '../payments/payments.module';
import { BankingConfigurationModule } from '../banking-configuration/banking-configuration.module';

@Module({
  imports: [EmailModule, UserAlertsModule, BidsModule, PaymentsModule, BankingConfigurationModule],
  providers: [SalesCron],
})
export class CronModule {}
