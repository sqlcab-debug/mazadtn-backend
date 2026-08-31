import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { DecisionEngineService } from './decision-engine.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';

class DismissDto { @IsOptional() @IsString() @MaxLength(500) reason?: string; }

/**
 * Decision Center — endpoints ADMIN (RBAC). RECOMMANDE / SCORE / ALERTE uniquement.
 * Aucune action externe, aucune dépense, aucune publication. Proposals → DRAFT only.
 */
@Controller('admin/growth/decisions')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class DecisionEngineController {
  constructor(private readonly svc: DecisionEngineService) {}

  @Get() list(@Query('limit') limit?: string) { return this.svc.list(limit ? Number(limit) : 100); }
  @Get('lots/:id') get(@Param('id') id: string) { return this.svc.getForLot(id); }
  @Post('lots/:id/recompute') recompute(@Req() r: any, @Param('id') id: string) { return this.svc.computeForLot(id, r.user?.sub); }
  @Post('recompute') batch(@Req() r: any, @Query('limit') limit?: string) { return this.svc.recomputeBatch(limit ? Number(limit) : 50, r.user?.sub); }

  @Post('recommendations/:id/dismiss') dismiss(@Req() r: any, @Param('id') id: string, @Body() b: DismissDto) { return this.svc.dismissRecommendation(id, b?.reason || '', r.user?.sub); }
  @Post('recommendations/:id/create-campaign-draft') draft(@Req() r: any, @Param('id') id: string) { return this.svc.createCampaignDraftFromRecommendation(id, r.user?.sub); }

  @Get('alerts/list') alerts() { return this.svc.listAlerts(); }
  @Post('alerts/:id/ack') ack(@Req() r: any, @Param('id') id: string) { return this.svc.acknowledgeAlert(id, r.user?.sub); }
}
