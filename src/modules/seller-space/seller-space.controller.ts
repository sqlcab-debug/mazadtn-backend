import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { SellerSpaceService } from './seller-space.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { CreateSaleDto } from './dto/create-sale.dto';
import { UpdateSaleDto } from './dto/update-sale.dto';
import { CreateLotDto } from './dto/create-lot.dto';
import { UpdateLotDto } from './dto/update-lot.dto';

// M2: Strict rate-limiting on all seller mutations (10 req/min per user)
const SELLER_MUTATION_THROTTLE = { default: { ttl: 60_000, limit: 10 } };

@Controller('seller')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SELLER, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class SellerSpaceController {
  constructor(private readonly sellerSpaceService: SellerSpaceService) {}

  // ================= SALES =================

  @Get('sales')
  getSellerSales(@Req() req: any) {
    return this.sellerSpaceService.getSellerSales(req.user.sub);
  }

  @Post('sales')
  @Throttle(SELLER_MUTATION_THROTTLE)
  createSellerSale(@Req() req: any, @Body() payload: CreateSaleDto) {
    // Override seller_user_id with authenticated user — never trust client-supplied value
    return this.sellerSpaceService.createSellerSale({ ...payload, seller_user_id: req.user.sub });
  }

  @Patch('sales/:id')
  @Throttle(SELLER_MUTATION_THROTTLE)
  updateSellerSale(@Param('id') id: string, @Req() req: any, @Body() payload: UpdateSaleDto) {
    return this.sellerSpaceService.updateSellerSale(id, req.user.sub, payload);
  }

  @Post('sales/:id/submit')
  @Throttle(SELLER_MUTATION_THROTTLE)
  submitSaleForReview(@Param('id') id: string, @Req() req: any) {
    return this.sellerSpaceService.submitSaleForReview(id, req.user.sub);
  }

  @Delete('sales/:id')
  @Throttle(SELLER_MUTATION_THROTTLE)
  deleteSellerSale(@Param('id') id: string, @Req() req: any) {
    return this.sellerSpaceService.deleteSellerSale(id, req.user.sub);
  }

  // ================= PAIEMENTS (Finances vendeur) =================

  @Get('payments')
  getSellerPayments(@Req() req: any) {
    return this.sellerSpaceService.getSellerPayments(req.user.sub);
  }

  // Le vendeur vérifie le code de retrait de l'acheteur → confirme la remise du lot.
  @Post('payments/:id/verify-pickup')
  @Throttle(SELLER_MUTATION_THROTTLE)
  verifyPickup(@Param('id') id: string, @Body() body: { code?: string }, @Req() req: any) {
    return this.sellerSpaceService.verifyPickupBySeller(req.user.sub, id, body?.code || '');
  }

  // ================= LOTS =================

  @Get('lots')
  getSellerLots(@Req() req: any) {
    return this.sellerSpaceService.getSellerLots(req.user.sub);
  }

  @Get('sales/:saleId/lots')
  getSellerLotsBySaleId(@Req() req: any, @Param('saleId') saleId: string) {
    return this.sellerSpaceService.getSellerLotsBySaleId(req.user.sub, saleId);
  }

  @Post('lots')
  @Throttle(SELLER_MUTATION_THROTTLE)
  createLot(@Req() req: any, @Body() payload: CreateLotDto) {
    return this.sellerSpaceService.createLot(req.user.sub, payload);
  }

  @Patch('lots/:id')
  @Throttle(SELLER_MUTATION_THROTTLE)
  updateLot(@Param('id') id: string, @Req() req: any, @Body() payload: UpdateLotDto) {
    return this.sellerSpaceService.updateLot(id, req.user.sub, payload);
  }

  @Post('lots/:id/disable')
  @Throttle(SELLER_MUTATION_THROTTLE)
  disableLot(@Param('id') id: string, @Req() req: any) {
    return this.sellerSpaceService.disableLot(id, req.user.sub);
  }

  @Delete('lots/:id')
  @Throttle(SELLER_MUTATION_THROTTLE)
  deleteLot(@Param('id') id: string, @Req() req: any) {
    return this.sellerSpaceService.deleteLot(id, req.user.sub);
  }

  // ── Modèles de lot ───────────────────────────────────────────────────────────
  @Get('lot-templates')
  getLotTemplates(@Req() req: any) {
    return this.sellerSpaceService.getLotTemplates(req.user.sub);
  }

  @Post('lot-templates')
  @Throttle(SELLER_MUTATION_THROTTLE)
  createLotTemplate(@Req() req: any, @Body() body: any) {
    return this.sellerSpaceService.createLotTemplate(req.user.sub, body);
  }

  @Delete('lot-templates/:id')
  @Throttle(SELLER_MUTATION_THROTTLE)
  deleteLotTemplate(@Param('id') id: string, @Req() req: any) {
    return this.sellerSpaceService.deleteLotTemplate(req.user.sub, id);
  }

  // ── Sécurité / compte ────────────────────────────────────────────────────────
  @Get('account')
  getAccount(@Req() req: any) {
    return this.sellerSpaceService.getAccountInfo(req.user.sub);
  }

  @Post('account/change-password')
  @Throttle(SELLER_MUTATION_THROTTLE)
  changePassword(@Req() req: any, @Body() body: any) {
    return this.sellerSpaceService.changePassword(
      req.user.sub, body?.currentPassword, body?.newPassword,
    );
  }
}
