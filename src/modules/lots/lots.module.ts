import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LotsController } from './lots.controller';
import { LotsService } from './lots.service';
import { Lot } from './entities/lot.entity';
import { Category } from '../categories/entities/category.entity';
import { Sale } from '../sales/entities/sale.entity';
import { LotPhoto } from '../lot-photos/entities/lot-photo.entity';
import { SellerReviewsModule } from '../seller-reviews/seller-reviews.module';
import { EmailModule } from '../email/email.module';
import { ContentTranslationModule } from '../content-translation/content-translation.module';

@Module({
  imports: [TypeOrmModule.forFeature([Lot, Category, Sale, LotPhoto]), SellerReviewsModule, EmailModule, ContentTranslationModule],
  controllers: [LotsController],
  providers: [LotsService],
  exports: [LotsService],
})
export class LotsModule {}
