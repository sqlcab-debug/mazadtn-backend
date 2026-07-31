import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { MfaEnforcementGuard } from '../../security/guards/mfa-enforcement.guard';
import { CancellationsService } from '../cancellations.service';
import { RequestCancellationDto } from '../dto/request-cancellation.dto';
import {
  BailiffApproveCancellationDto,
  RejectCancellationDto,
} from '../dto/reject-cancellation.dto';
import {
  BailiffDecision,
  CancellationEntityType,
} from '../enums/cancellation.enums';
import { BailiffGuard } from '../guards/bailiff.guard';
import { buildAuditContext } from '../helpers/audit-snapshot.helper';

/**
 * Endpoints d'annulation pour les huissiers (BAILIFF).
 *
 * Le BailiffGuard vérifie :
 *  - rôle huissier (ou super_admin)
 *  - assignation à la vente (ou appartenance au bureau propriétaire)
 *
 * Pour les demandes existantes (decide-pending), le guard ne peut pas
 * vérifier l'assignation depuis l'URL (pas de saleId/lotId direct),
 * donc le service refait le check à partir de la cancellationRequest.
 */
@Controller()
@UseGuards(JwtAuthGuard, BailiffGuard)
export class BailiffCancellationsController {
  constructor(private readonly cancellationsService: CancellationsService) {}

  // ============================ SALES ============================

  @Post('bailiff/sales/:id/request-cancellation')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  async requestSaleCancellation(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RequestCancellationDto,
    @Req() req: any,
  ) {
    const actor = this.extractActor(req);
    const auditContext = buildAuditContext(req);
    return this.cancellationsService.requestCancellation({
      entityType: CancellationEntityType.SALE,
      entityId: id,
      actor,
      dto,
      auditContext,
      isBailiffFlow: true,
    });
  }

  // P7-FIX (2026-05-25): MFA obligatoire sur les décisions juridiques huissier.
  // Une décision d'annulation est irréversible (gel de vente, transfert ou restitution
  // fonds) — exige le 2FA pour résister à la compromission de compte.
  @Post('bailiff/cancellation-requests/:requestId/approve')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @UseGuards(MfaEnforcementGuard)
  async approveBailiffDecision(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() body: BailiffApproveCancellationDto,
    @Req() req: any,
  ) {
    const actor = this.extractActor(req);
    const auditContext = buildAuditContext(req);
    return this.cancellationsService.bailiffDecide(
      requestId,
      BailiffDecision.APPROVED,
      actor,
      auditContext,
      body,
    );
  }

  @Post('bailiff/cancellation-requests/:requestId/reject')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @UseGuards(MfaEnforcementGuard)
  async rejectBailiffDecision(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() body: RejectCancellationDto,
    @Req() req: any,
  ) {
    const actor = this.extractActor(req);
    const auditContext = buildAuditContext(req);
    return this.cancellationsService.bailiffDecide(
      requestId,
      BailiffDecision.REJECTED,
      actor,
      auditContext,
      body,
    );
  }

  // ============================ LOTS ============================

  @Post('bailiff/lots/:lotId/request-cancellation')
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  async requestLotCancellation(
    @Param('lotId', ParseUUIDPipe) lotId: string,
    @Body() dto: RequestCancellationDto,
    @Req() req: any,
  ) {
    const actor = this.extractActor(req);
    const auditContext = buildAuditContext(req);
    return this.cancellationsService.requestCancellation({
      entityType: CancellationEntityType.LOT,
      entityId: lotId,
      actor,
      dto,
      auditContext,
      isBailiffFlow: true,
    });
  }

  // ============================ LISTING ==========================

  @Get('bailiff/cancellation-requests')
  async listPending(@Req() req: any) {
    const actor = this.extractActor(req);
    return this.cancellationsService.listPending(actor.role, actor.sub);
  }

  @Get('bailiff/cancellation-requests/:id')
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.cancellationsService.findById(id);
  }

  // ============================ HELPERS ==========================

  private extractActor(req: any) {
    const u = req.user || {};
    return {
      sub: u.sub || u.id,
      role: String(u.role || '').toLowerCase(),
      email: u.email,
      full_name: u.full_name || u.fullName,
    };
  }
}
