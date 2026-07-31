import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { Public } from '../security/decorators/public.decorator';
import type { CreateReviewDto } from './seller-reviews.service';
import { SellerReviewsService } from './seller-reviews.service';

// ── Routes acheteur / public ─────────────────────────────────────────────────

@Controller('seller-reviews')
export class SellerReviewsController {
  constructor(private readonly svc: SellerReviewsService) {}

  /**
   * POST /seller-reviews
   * Crée un avis. L'acheteur doit avoir un paiement "paid" pour ce lot.
   * Anti-abus: max 5 avis par minute par IP.
   */
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post()
  async create(@Body() body: CreateReviewDto, @Request() req: any) {
    return this.svc.create(body, req.user);
  }

  /**
   * GET /seller-reviews/seller/:sellerId
   * Fiche publique d'un vendeur : note moyenne, avis visibles, badge.
   */
  @Public()
  @Get('seller/:sellerId')
  async findBySeller(@Param('sellerId') sellerId: string) {
    return this.svc.findBySeller(sellerId);
  }

  /**
   * GET /seller-reviews/seller/:sellerId/stats
   * Stats seules (sans les avis complets) — pour widgets/aperçu.
   */
  @Public()
  @Get('seller/:sellerId/stats')
  async getSellerStats(@Param('sellerId') sellerId: string) {
    return this.svc.getSellerStats(sellerId);
  }

  /**
   * GET /seller-reviews/my-seller-reviews
   * Avis que l'acheteur connecté a déjà soumis.
   */
  @UseGuards(JwtAuthGuard)
  @Get('my-seller-reviews')
  async findMyReviews(@Request() req: any) {
    const userId = req.user?.sub || req.user?.id || '';
    return this.svc.findMyReviews(userId);
  }

  /**
   * GET /seller-reviews/can-review/:paymentId
   * Vérifie si l'acheteur peut noter le vendeur pour ce paiement.
   * Répond { canReview: true/false, reason?: string }.
   */
  @UseGuards(JwtAuthGuard)
  @Get('can-review/:paymentId')
  async canReview(
    @Param('paymentId') paymentId: string,
    @Request() req: any,
  ) {
    const userId = req.user?.sub || req.user?.id || '';
    return this.svc.canReview(paymentId, userId);
  }
}

// ── Routes admin ─────────────────────────────────────────────────────────────

@Controller('admin/seller-reviews')
export class AdminSellerReviewsController {
  constructor(private readonly svc: SellerReviewsService) {}

  /**
   * GET /admin/seller-reviews
   * Liste paginée de tous les avis (admin).
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get()
  async findAll(
    @Query('page') page = '1',
    @Query('limit') limit = '50',
  ) {
    return this.svc.findAll(Number(page), Number(limit));
  }

  /**
   * PATCH /admin/seller-reviews/:id/hide
   * Masque un avis abusif. L'avis ne compte plus dans la moyenne.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch(':id/hide')
  async hide(@Param('id') id: string) {
    return this.svc.hide(id);
  }

  /**
   * PATCH /admin/seller-reviews/:id/show
   * Réaffiche un avis précédemment masqué.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch(':id/show')
  async show(@Param('id') id: string) {
    return this.svc.show(id);
  }
}
