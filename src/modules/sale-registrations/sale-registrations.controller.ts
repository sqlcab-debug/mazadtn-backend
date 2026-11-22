/**
 * SaleRegistrationsController
 *
 * Routes :
 *  POST   /sales/:saleId/register               — Acheteur s'inscrit à une vente
 *  POST   /sales/:saleId/register/pay-caution   — Acheteur paie la caution
 *  GET    /sales/:saleId/my-registration        — Acheteur consulte son statut
 *  GET    /sales/:saleId/registrations          — Admin : liste toutes les inscriptions
 *  PATCH  /sales/:saleId/registrations/:id/approve — Admin : approuve
 *  PATCH  /sales/:saleId/registrations/:id/reject  — Admin : rejette
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SaleRegistrationsService } from './sale-registrations.service';
import { RegisterForSaleDto } from './dto/register-for-sale.dto';
import { PayCautionDto } from './dto/pay-caution.dto';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { Throttle } from '@nestjs/throttler';

@Controller('sales')
export class SaleRegistrationsController {
  constructor(private readonly service: SaleRegistrationsService) {}

  // ─── Acheteur ─────────────────────────────────────────────────────────────

  /**
   * POST /sales/:saleId/register
   * L'acheteur connecté s'inscrit à la vente.
   * Si caution_enabled=false → status='approved' immédiatement.
   * Si caution_enabled=true  → status='pending_payment', acheteur doit payer la caution.
   */
  @Post(':saleId/register')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  async register(
    @Param('saleId') saleId: string,
    @Req() req: any,
    @Body() dto: RegisterForSaleDto,
  ) {
    const user = req.user;
    return this.service.register(saleId, user.sub, user.email, dto);
  }

  /**
   * POST /sales/:saleId/register/pay-caution
   * L'acheteur déclare le paiement de sa caution.
   * Passe le statut 'pending_payment' → 'approved'.
   */
  @Post(':saleId/register/pay-caution')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  async payCaution(
    @Param('saleId') saleId: string,
    @Req() req: any,
    @Body() dto: PayCautionDto,
  ) {
    return this.service.payCaution(saleId, req.user.sub, dto);
  }

  /**
   * GET /sales/:saleId/my-registration
   * L'acheteur consulte son statut d'inscription.
   */
  @Get(':saleId/my-registration')
  async getMyRegistration(
    @Param('saleId') saleId: string,
    @Req() req: any,
  ) {
    const reg = await this.service.getMyRegistration(saleId, req.user.sub);
    if (!reg) {
      return { registered: false, status: null, caution_paid: false };
    }
    return { registered: true, ...reg };
  }

  // ─── Admin / Vendeur ──────────────────────────────────────────────────────

  /**
   * GET /sales/:saleId/registrations/count
   * Admin ou vendeur propriétaire : total des inscriptions (TOUS statuts).
   * Alimente le compteur du panneau « Détails de la vente ».
   */
  @Get(':saleId/registrations/count')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SELLER, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async getRegistrationsCount(
    @Param('saleId') saleId: string,
    @Req() req: any,
  ) {
    return this.service.countRegistrationsForSale(saleId, {
      userId: req.user?.sub ?? req.user?.id ?? null,
      role: req.user?.role ?? null,
    });
  }

  /**
   * GET /sales/:saleId/registrations/summary?page&pageSize&status
   * Admin ou vendeur propriétaire : résumé paginé (prénom, nom, date, statut).
   * Champs minimisés (pas d'e-mail/user_id/caution). Pagination + filtre statut
   * côté serveur. Même périmètre que /registrations et /count.
   */
  @Get(':saleId/registrations/summary')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SELLER, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async getRegistrationsSummary(
    @Param('saleId') saleId: string,
    @Req() req: any,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('status') status?: string,
  ) {
    return this.service.getRegistrationsSummary(
      saleId,
      {
        userId: req.user?.sub ?? req.user?.id ?? null,
        role: req.user?.role ?? null,
      },
      {
        page: page != null ? Number(page) : undefined,
        pageSize: pageSize != null ? Number(pageSize) : undefined,
        status: status ?? null,
      },
    );
  }

  /**
   * GET /sales/:saleId/registrations
   * Admin ou vendeur : liste toutes les inscriptions pour cette vente.
   */
  @Get(':saleId/registrations')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SELLER, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async getRegistrations(@Param('saleId') saleId: string, @Req() req: any) {
    // F-AUTHZ-REG : on transmet l'identité de l'appelant pour le scoping propriétaire.
    return this.service.getRegistrationsForSale(saleId, {
      userId: req.user?.sub ?? req.user?.id ?? null,
      role: req.user?.role ?? null,
    });
  }

  /**
   * PATCH /sales/:saleId/registrations/:id/approve
   * Admin approuve manuellement une inscription.
   */
  @Patch(':saleId/registrations/:id/approve')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  async approve(@Param('id') id: string) {
    return this.service.approveRegistration(id);
  }

  /**
   * PATCH /sales/:saleId/registrations/:id/reject
   * Admin rejette une inscription.
   */
  @Patch(':saleId/registrations/:id/reject')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  async reject(
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    return this.service.rejectRegistration(id, body?.reason);
  }
}
