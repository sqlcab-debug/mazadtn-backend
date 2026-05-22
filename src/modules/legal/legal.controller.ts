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
} from './dto/resubmit.dto';

/**
 * Endpoints du workflow de révision juridique.
 *
 * Workflow :
 *   Supervisor : POST /legal/sales/:id/assign           → assigne huissier
 *   Bailiff    : POST /legal/sales/:id/resubmit         → renvoie au superviseur
 *   Supervisor : POST /legal/sales/:id/supervisor-publish → publie
 *   N'importe  : GET  /legal/sales/:id/history          → historique
 *   N'importe  : GET  /legal/sales/pending              → liste en attente
 *   Supervisor : GET  /legal/admin/bailiffs             → liste huissiers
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
    };
  }

  @Get('sales/pending')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPERVISOR,
    UserRole.BAILIFF,
  )
  async listPending() {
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
}
