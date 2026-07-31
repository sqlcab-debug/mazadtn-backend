import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SellerReview } from './entities/seller-review.entity';
import { SellerReviewsService } from './seller-reviews.service';
import {
  AdminSellerReviewsController,
  SellerReviewsController,
} from './seller-reviews.controller';

@Module({
  imports: [TypeOrmModule.forFeature([SellerReview])],
  controllers: [SellerReviewsController, AdminSellerReviewsController],
  providers: [SellerReviewsService],
  exports: [SellerReviewsService],
})
export class SellerReviewsModule {}
