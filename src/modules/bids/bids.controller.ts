import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { Public } from '../security/decorators/public.decorator';
import { BidsService } from './bids.service';

@Controller('bids')
export class BidsController {

  constructor(private readonly bidsService: BidsService) {}

  /**
   * GET /bids — list ALL bids with full PII (email, userName).
   * SECURITY: restricted to admin/super_admin only.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get()
  async findAll() {
    return this.bidsService.findAll();
  }

  /**
   * GET /bids/lot/:lotId — public bid history for a lot.
   * PII (email, full userName) is stripped for public view.
   */
  @Public()
  @Get('lot/:lotId')
  async findByLot(@Param('lotId') lotId: string) {
    const bids = await this.bidsService.findByLot(lotId);
    // Strip PII from public response
    return bids.map((bid: any) => ({
      id: bid.id,
      amount: bid.amount,
      status: bid.status,
      bidderInitials: bid.userName
        ? bid.userName.split(' ').map((p: string) => p[0] || '').join('').toUpperCase().slice(0, 2)
        : '**',
      bidTime: bid.bidTime,
      isProxy: bid.isProxy,
    }));
  }

  /**
   * GET /bids/lot/:lotId/admin — full bid history with PII — admin only.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('lot/:lotId/admin')
  async findByLotAdmin(@Param('lotId') lotId: string) {
    return this.bidsService.findByLot(lotId);
  }

  /**
   * DELETE /bids/lot/:lotId/reset — admin : réinitialise les enchères d'un lot
   * (supprime les enchères + remet le lot au prix de départ). Nettoyage de
   * données de test.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Delete('lot/:lotId/reset')
  async resetLotBids(@Param('lotId') lotId: string) {
    return this.bidsService.resetLotBids(lotId);
  }

  /**
   * GET /bids/my — authenticated buyer's own bid history, enriched with lot data.
   */
  @UseGuards(JwtAuthGuard)
  @Get('my')
  async findMyBids(@Request() req: any) {
    const userId = req.user?.sub || req.user?.id || '';
    return this.bidsService.findMyBids(userId);
  }

  /**
   * POST /bids — place a bid. Requires authentication.
   */
  @UseGuards(JwtAuthGuard)
  @Post()
  async create(
    @Body() body: any,
    @Request() req: any,
  ) {
    return this.bidsService.create(body, req.user);
  }
}
