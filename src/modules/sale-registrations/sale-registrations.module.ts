import { Module } from '@nestjs/common';
import { SaleRegistrationsController } from './sale-registrations.controller';
import { SaleRegistrationsService } from './sale-registrations.service';

@Module({
  controllers: [SaleRegistrationsController],
  providers: [SaleRegistrationsService],
  exports: [SaleRegistrationsService],
})
export class SaleRegistrationsModule {}
