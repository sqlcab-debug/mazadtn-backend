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
import { Roles, UserRole } from '../../security/decorators/roles.decorator';
import { RolesGuard } from '../../security/guards/roles.guard';
import { CancellationsService } from '../cancellations.service';
import { RequestCancellationDto } from '../dto/request-cancellation.dto';
import {
  BailiffApproveCancellationDto,
  RejectCancellationDto,
} from '../dto/reject-cancellation.dto';
import { ForceCancelDto } from '../dto/force-cancel.dto';
import { CancellationEntityType } from '../enums/cancellation.enums';
import { buildAuditContext } from '../helpers/audit-snapshot.helper';

/**
 * Endpoints d'annulation pour admin/superviseur/super-admin.
 *
 * Workflow général :
 *   1. POST /admin/sales/:id/request-cancellation  → crée la demande, gèle l'entité
 *   2. (Si enchères) attendre décision huissier (POST /bailiff/...)
 *   3. POST /admin/sales/:id/approve-cancellation   → finalise (statut CANCELLED)
 *   ou POST /admin/sales/:id/reject-cancellation    → restaure
 *
 * FORCE_CANCEL : POST /admin/sales/:id/force-cancel (SUPER_ADMIN uniquement, bypass)
 */
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class AdminCancellationsController {
  constructor(private readonly cancellationsService: CancellationsService) {}

  // ============================ SALES ============================

  @Post('admin/sales/:id/request-cancellation')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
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
    });
  }

  @Post('admin/sales/cancellation-requests/:requestId/approve')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  async approveSaleCancellation(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() body: { decisionReason?: string } | undefined,
    @Req() req: any,
  ) {
    const actor = this.extractActor(req);
    const auditContext = buildAuditContext(req);
    return this.cancellationsService.approveCancellation({
      requestId,
      actor,
      auditContext,
      decisionReason: body?.decisionReason,
    });
  }

  @Post('admin/sales/cancellation-requests/:requestId/reject')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  async rejectSaleCancellation(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() dto: RejectCancellationDto,
    @Req() req: any,
  ) {
    const actor = this.extractActor(req);
    const auditContext = buildAuditContext(req);
    return this.cancellationsService.rejectCancellation(requestId, dto, actor, auditContext);
  }

  @Post('admin/sales/:id/force-cancel')
  @Roles(UserRole.SUPER_ADMIN)
  @HttpCode(200)
  @Throttle({ default: { ttl: 300000, limit: 3 } })
  async forceSaleCancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ForceCancelDto,
    @Req() req: any,
  ) {
    const actor = this.extractActor(req);
    const auditContext = buildAuditContext(req);
    return this.cancellationsService.forceCancel({
      entityType: CancellationEntityType.SALE,
      entityId: id,
      actor,
      dto,
      auditContext,
    });
  }

  // ============================ LOTS ============================

  @Post('admin/lots/:id/request-cancellation')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  async requestLotCancellation(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RequestCancellationDto,
    @Req() req: any,
  ) {
    const actor = this.extractActor(req);
    const auditContext = buildAuditContext(req);
    return this.cancellationsService.requestCancellation({
      entityType: CancellationEntityType.LOT,
      entityId: id,
      actor,
      dto,
      auditContext,
    });
  }

  @Post('admin/lots/cancellation-requests/:requestId/approve')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  async approveLotCancellation(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() body: { decisionReason?: string } | undefined,
    @Req() req: any,
  ) {
    const actor = this.extractActor(req);
    const auditContext = buildAuditContext(req);
    return this.cancellationsService.approveCancellation({
      requestId,
      actor,
      auditContext,
      decisionReason: body?.decisionReason,
    });
  }

  @Post('admin/lots/cancellation-requests/:requestId/reject')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  async rejectLotCancellation(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() dto: RejectCancellationDto,
    @Req() req: any,
  ) {
    const actor = this.extractActor(req);
    const auditContext = buildAuditContext(req);
    return this.cancellationsService.rejectCancellation(requestId, dto, actor, auditContext);
  }

  @Post('admin/lots/:id/force-cancel')
  @Roles(UserRole.SUPER_ADMIN)
  @HttpCode(200)
  @Throttle({ default: { ttl: 300000, limit: 3 } })
  async forceLotCancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ForceCancelDto,
    @Req() req: any,
  ) {
    const actor = this.extractActor(req);
    const auditContext = buildAuditContext(req);
    return this.cancellationsService.forceCancel({
      entityType: CancellationEntityType.LOT,
      entityId: id,
      actor,
      dto,
      auditContext,
    });
  }

  // ============================ LISTING ============================

  @Get('admin/cancellation-requests')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  async listPending(@Req() req: any) {
    const actor = this.extractActor(req);
    return this.cancellationsService.listPending(actor.role, actor.sub);
  }

  @Get('admin/cancellation-requests/:id')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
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
