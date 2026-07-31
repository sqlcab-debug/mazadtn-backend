import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { FraudControlService, FraudActor } from './fraud-control.service';
import { FraudDetectionService } from './fraud-detection.service';
import { UpdateFraudStatusDto, AssignFraudDto, FraudCommentDto } from './dto/fraud.dto';

/**
 * F1.2D — Contrôle Fraude (EXPLOITATION). Admin / Super-admin uniquement.
 * Mode ALERTE + ANALYSE : consultation, suivi, commentaires, statuts, assignation.
 * AUCUN endpoint ne bloque/supprime/sanctionne un utilisateur ou une donnée métier.
 */
@Controller('admin/fraud')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class FraudControlController {
  constructor(
    private readonly fraud: FraudControlService,
    private readonly detection: FraudDetectionService,
  ) {}

  @Get('summary')
  summary() {
    return this.fraud.summary();
  }

  @Get('alerts')
  list(
    @Query('status') status?: string,
    @Query('severity') severity?: string,
    @Query('type') type?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('userId') userId?: string,
    @Query('sellerId') sellerId?: string,
  ) {
    return this.fraud.listAlerts({ status, severity, type, from, to, userId, sellerId });
  }

  /** Lance le moteur de détection READ-ONLY (crée uniquement des alertes). */
  @Post('scan')
  @Throttle({ default: { ttl: 60000, limit: 6 } })
  scan() {
    return this.detection.runScan();
  }

  @Get('alerts/:id')
  getOne(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.fraud.getAlert(id, this.actor(req));
  }

  @Patch('alerts/:id/status')
  setStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateFraudStatusDto, @Req() req: any) {
    return this.fraud.setStatus(id, this.actor(req), dto);
  }

  @Patch('alerts/:id/assign')
  assign(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignFraudDto, @Req() req: any) {
    return this.fraud.assign(id, this.actor(req), dto);
  }

  @Post('alerts/:id/comment')
  @Throttle({ default: { ttl: 60000, limit: 60 } })
  comment(@Param('id', ParseUUIDPipe) id: string, @Body() dto: FraudCommentDto, @Req() req: any) {
    return this.fraud.comment(id, this.actor(req), dto);
  }

  @Get('users/:id/risk-profile')
  userRisk(@Param('id', ParseUUIDPipe) id: string) {
    return this.fraud.riskProfile('user', id);
  }

  @Get('sellers/:id/risk-profile')
  sellerRisk(@Param('id', ParseUUIDPipe) id: string) {
    return this.fraud.riskProfile('seller', id);
  }

  @Get('buyers/:id/risk-profile')
  buyerRisk(@Param('id', ParseUUIDPipe) id: string) {
    return this.fraud.riskProfile('buyer', id);
  }

  private actor(req: any): FraudActor {
    const u = req.user || {};
    return {
      sub: u.sub || u.id,
      role: String(u.role || '').toLowerCase(),
      email: u.email,
      fullName: u.full_name || u.fullName,
    };
  }
}
