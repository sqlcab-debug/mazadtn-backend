import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsIn, IsNumber, IsObject, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { CampaignManagerService } from './campaign-manager.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';

class CreateDto {
  @IsString() @MaxLength(160) name!: string;
  @IsOptional() @IsString() @MaxLength(64) saleId?: string;
  @IsOptional() @IsIn(['TRAFFIC', 'REGISTRATIONS', 'LOT_VIEWS', 'BIDDERS', 'BIDS', 'AUCTION_AWARENESS']) objective?: string;
}
class LotsDto { @IsArray() @ArrayMaxSize(200) lotIds!: string[]; }
class AudienceDto { @IsObject() definition!: Record<string, unknown>; }
class CreativesDto { @IsArray() @ArrayMaxSize(50) draftIds!: string[]; }
class BudgetDto {
  @IsOptional() @IsString() currency?: string;
  @IsNumber() @Min(0) totalBudgetTnd!: number;
  @IsOptional() @IsNumber() @Min(0) dailyBudgetTnd?: number;
  @IsOptional() @IsString() startAt?: string;
  @IsOptional() @IsString() endAt?: string;
}

/**
 * Campaign Manager — endpoints ADMIN (RBAC). Prépare/valide/simule (DRY-RUN).
 * Ne publie RIEN, ne dépense RIEN. `publish` renvoie toujours une erreur (fail-closed).
 */
// Préfixe DÉDIÉ (≠ growth-engine `admin/growth/campaigns`) pour éviter la collision de
// routes qui faisait gagner le DTO growth-engine (rejet de saleId/objective). 2026-09-23.
@Controller('admin/growth/campaign-manager')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class CampaignManagerController {
  constructor(private readonly svc: CampaignManagerService) {}

  @Get() list() { return this.svc.list(); }
  @Post() create(@Req() r: any, @Body() b: CreateDto) { return this.svc.createPlan(b, r.user?.sub); }
  @Get(':id') get(@Param('id') id: string) { return this.svc.get(id); }
  @Get(':id/validate') validate(@Param('id') id: string) { return this.svc.validate(id); }
  @Get(':id/performance') perf(@Param('id') id: string) { return this.svc.getPerformance(id); }

  @Post(':id/lots') lots(@Req() r: any, @Param('id') id: string, @Body() b: LotsDto) { return this.svc.addLots(id, b.lotIds, r.user?.sub); }
  @Post(':id/audience') audience(@Req() r: any, @Param('id') id: string, @Body() b: AudienceDto) { return this.svc.setAudience(id, b.definition, r.user?.sub); }
  @Post(':id/creatives') creatives(@Req() r: any, @Param('id') id: string, @Body() b: CreativesDto) { return this.svc.assignCreatives(id, b.draftIds, r.user?.sub); }
  @Post(':id/budget') budget(@Req() r: any, @Param('id') id: string, @Body() b: BudgetDto) { return this.svc.setBudget(id, b, r.user?.sub); }
  @Post(':id/schedule') schedule(@Req() r: any, @Param('id') id: string) { return this.svc.planSchedule(id, r.user?.sub); }

  @Post(':id/submit') submit(@Req() r: any, @Param('id') id: string) { return this.svc.transition(id, 'READY_FOR_REVIEW', r.user?.sub); }
  @Post(':id/approve') approve(@Req() r: any, @Param('id') id: string) { return this.svc.transition(id, 'APPROVED', r.user?.sub); }
  @Post(':id/cancel') cancel(@Req() r: any, @Param('id') id: string) { return this.svc.transition(id, 'CANCELLED', r.user?.sub); }
  @Post(':id/dry-run') dryRun(@Req() r: any, @Param('id') id: string) { return this.svc.dryRun(id, r.user?.sub); }

  /** Publication réelle — TOUJOURS bloquée en Phase 2 (fail-closed). */
  @Post(':id/publish') publish(@Param('id') id: string) { return this.svc.publish(id); }
}
