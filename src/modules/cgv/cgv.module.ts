import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CgvAcceptance } from './entities/cgv-acceptance.entity';
import { CgvController } from './cgv.controller';
import { CgvService } from './cgv.service';
import { SettingsModule } from '../settings/settings.module';

@Module({
  imports: [TypeOrmModule.forFeature([CgvAcceptance]), SettingsModule],
  controllers: [CgvController],
  providers: [CgvService],
  exports: [CgvService],
})
export class CgvModule {}
