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
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { MfaEnforcementGuard } from '../security/guards/mfa-enforcement.guard';
import { LegalService } from './legal.service';
import { AssignBailiffDto } from './dto/assign-bailiff.dto';
import {
  ResubmitDto,
  SupervisorPublishDto,
  RejectLegalDto,
} from './dto/resubmit.dto';
import { isBailiffRole } from '../../common/auth/role-aliases';

/**
 * Endpoints du workflow de révision juridique.
 *
 * Workflow :
 *   Supervisor : POST /legal/sales/:id/assign              → assigne huissier
 *   Bailiff    : POST /legal/sales/:id/resubmit            → valide + renvoie au superviseur
 *   Bailiff    : POST /legal/sales/:id/reject-by-bailiff   → REJET juridique (P2-FIX 2026-05-25)
 *   Supervisor : POST /legal/sales/:id/supervisor-publish  → publie
 *   N'importe  : GET  /legal/sales/:id/history             → historique
 *   N'importe  : GET  /legal/sales/pending                 → liste en attente
 *   Supervisor : GET  /legal/admin/bailiffs                → liste huissiers
 */
@Controller('legal')
@UseGuards(JwtAuthGuard, RolesGuard)
export class LegalController {
  constructor(private readonly legalService: LegalService) {}

  private extractActor(req: any) {
    const u = req?.user || {};
    return {
      id: u.id || u.sub,
      sub: u.sub || u.id,
      role: String(u.role || '').toLowerCase(),
      email: u.email || null,
    };
  }

  @Get('sales/pending')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPERVISOR,
    UserRole.BAILIFF,
  )
  async listPending(@Req() req: any) {
    // Scoping par rôle :
    //  • HUISSIER      → uniquement les dossiers qui lui sont assignés (r.bailiff_id = lui) ;
    //  • SUPERVISEUR   → uniquement les ventes de son périmètre (créées par lui ou ses vendeurs) ;
    //  • ADMIN/SUPER   → file GLOBALE (pour superviser/assigner à l'échelle plateforme).
    const role = String(req?.user?.role || '').toLowerCase();
    const uid = req?.user?.sub || req?.user?.id || null;
    if (isBailiffRole(role)) {
      return this.legalService.listPendingSales(uid);
    }
    if (role === 'supervisor') {
      return this.legalService.listPendingSales(undefined, uid);
    }
    return this.legalService.listPendingSales();
  }

  @Get('admin/bailiffs')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  async listBailiffs() {
    return this.legalService.listBailiffs();
  }

  @Get('sales/:id/history')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPERVISOR,
    UserRole.BAILIFF,
  )
  async getHistory(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.legalService.getHistory(id);
  }

  /**
   * PHASE 5A : MfaEnforcementGuard appliqué sur les endpoints juridiques
   * critiques (assign, resubmit, supervisor-publish). Refuse l'action avec
   * HTTP 428 si le compte huissier/admin n'a pas activé la MFA TOTP.
   */
  @Post('sales/:id/assign')
  @UseGuards(MfaEnforcementGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  @HttpCode(200)
  async assign(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AssignBailiffDto,
    @Req() req: any,
  ) {
    return this.legalService.assignBailiff({
      saleId: id,
      bailiffId: dto.bailiffId,
      actor: this.extractActor(req),
      notes: dto.notes,
    });
  }

  @Post('sales/:id/resubmit')
  @UseGuards(MfaEnforcementGuard)
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPERVISOR,
    UserRole.BAILIFF,
  )
  @HttpCode(200)
  async resubmit(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ResubmitDto,
    @Req() req: any,
  ) {
    return this.legalService.resubmit({
      saleId: id,
      actor: this.extractActor(req),
      notes: dto?.notes,
    });
  }

  @Post('sales/:id/supervisor-publish')
  @UseGuards(MfaEnforcementGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  @HttpCode(200)
  async supervisorPublish(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SupervisorPublishDto,
    @Req() req: any,
  ) {
    return this.legalService.supervisorPublish({
      saleId: id,
      actor: this.extractActor(req),
      notes: dto?.notes,
    });
  }

  /**
   * P2-FIX (2026-05-25) : POST /legal/sales/:id/reject-by-bailiff
   *
   * Faille J01 (audit 2026-05-25) : sans cet endpoint, un huissier assigné ne
   * pouvait PAS refuser une vente non-conforme au COC tunisien. Il était
   * contraint de valider ou de laisser la révision bloquée sans issue.
   *
   * Protection :
   * - MfaEnforcementGuard  : décision juridique irréversible → 2FA requis
   * - Seul l'huissier assigné (review.bailiff_id) OU admin peut rejeter
   * - Motif obligatoire (RejectLegalDto.reason : IsString + MaxLength 2000)
   * - Loggué dans legal_review_history + activity_logs + signature Ed25519
   * - Sale renvoyée en status='preparation' pour correction par l'organisateur
   */
  @Post('sales/:id/reject-by-bailiff')
  @UseGuards(MfaEnforcementGuard)
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPERVISOR,
    UserRole.BAILIFF,
  )
  @HttpCode(200)
  async rejectByBailiff(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RejectLegalDto,
    @Req() req: any,
  ) {
    return this.legalService.rejectByBailiff({
      saleId: id,
      actor: this.extractActor(req),
      reason: dto.reason,
    });
  }
}
