import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SellerSpaceController } from './seller-space.controller';
import { SellerSpaceService } from './seller-space.service';
import { FinancialSettlementModule } from '../financial-settlement/financial-settlement.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([]),
    FinancialSettlementModule, // F0.1 : capture des termes financiers vendeur (gaté OFF)
  ],
  controllers: [SellerSpaceController],
  providers: [SellerSpaceService],
  exports: [SellerSpaceService],
})
export class SellerSpaceModule {}