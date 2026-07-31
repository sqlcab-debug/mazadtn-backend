import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LotPhotosController } from './lot-photos.controller';
import { LotPhotosService } from './lot-photos.service';
import { LotPhoto } from './entities/lot-photo.entity';

@Module({
  imports: [
    MulterModule.register({}),
    TypeOrmModule.forFeature([LotPhoto]),
  ],
  controllers: [LotPhotosController],
  providers: [LotPhotosService],
  exports: [LotPhotosService],
})
export class LotPhotosModule {}
