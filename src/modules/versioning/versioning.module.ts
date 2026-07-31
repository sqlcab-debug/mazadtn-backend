import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { VersioningService } from './versioning.service';
import { ActivityLogChainService } from './activity-log-chain.service';
import { VersioningController } from './versioning.controller';
import { SaleVersion } from './entities/sale-version.entity';
import { LotVersion } from './entities/lot-version.entity';

@Module({
  imports: [TypeOrmModule.forFeature([SaleVersion, LotVersion])],
  controllers: [VersioningController],
  providers: [VersioningService, ActivityLogChainService],
  exports: [VersioningService, ActivityLogChainService],
})
export class VersioningModule {}
