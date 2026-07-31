import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Payment } from './entities/payment.entity';
import { Lot } from '../lots/entities/lot.entity';
import { Bid } from '../bids/entities/bid.entity';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { EmailModule } from '../email/email.module';
import { PricingModule } from '../pricing/pricing.module';
import { FinancialSettlementModule } from '../financial-settlement/financial-settlement.module';
import { BankingConfigurationModule } from '../banking-configuration/banking-configuration.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Payment, Lot, Bid]),
    EmailModule,
    PricingModule, // Sprint A : CommissionEngineService (calcul clôture depuis snapshot)
    FinancialSettlementModule, // Sprint F0 : règlement TTC à la clôture (gaté)
    BankingConfigurationModule, // Banking Center : snapshot bancaire immuable (gaté)
  ],
  controllers: [PaymentsController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
