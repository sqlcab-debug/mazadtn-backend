import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { IsOptional, IsString } from 'class-validator';
import { TemporalGrowthDataService } from './temporal-growth-data.service';
import { TemporalAlertService } from './alerting/temporal-alert.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';

/** Capture manuelle : NOW uniquement. AUCUN paramètre de date rétroactive (§42/§43). */
class ManualCaptureDto {
  @IsOptional() @IsString() lotId?: string;
  // Volontairement : PAS de champ capturedAt/date → impossible de backdater via l'API.
}

/**
 * Data Collection — endpoints ADMIN (RBAC). COLLECTE / MESURE / AUDIT uniquement.
 * Aucune activation ML, aucune inférence, aucune campagne, aucun appel externe, 0 dépense.
 */
@Controller('admin/growth/data-collection')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class TemporalCollectionController {
  constructor(
    private readonly svc: TemporalGrowthDataService,
    private readonly alerts: TemporalAlertService,
  ) {}

  @Get('status') status() { return this.svc.getStatus(Date.now()); }
  @Get('temporal-coverage') coverage() { return this.svc.getCoverage(Date.now()); }
  @Get('backfill-audit') backfill() { return this.svc.backfillAudit(); }
  @Get('storage-estimate') storage() { return this.svc.storageEstimate(); }
  @Get('lots/:id/history') history(@Param('id') id: string) { return this.svc.getHistory(id); }
  @Get('lots/:id/as-of') asOf(@Param('id') id: string, @Query('ts') ts?: string) {
    const t = ts ? Number(ts) : Date.now();
    if (!Number.isFinite(t)) throw new BadRequestException('ts invalide');
    return this.svc.getSnapshotAsOf(id, t);
  }

  /** Capture manuelle = NOW. Rejette toute tentative de backdating. */
  @Post('capture') capture(@Req() r: any, @Body() b: ManualCaptureDto) {
    if (b && ('capturedAt' in (b as any) || 'date' in (b as any) || 'ts' in (b as any))) {
      throw new BadRequestException('Backdating interdit : la capture manuelle est toujours NOW.');
    }
    if (!b?.lotId) throw new BadRequestException('lotId requis');
    return this.svc.captureLot(b.lotId, Date.now(), 'MANUAL', r.user?.sub);
  }

  @Post('lots/:id/outcome') outcome(@Req() r: any, @Param('id') id: string) { return this.svc.recordOutcome(id, Date.now(), r.user?.sub); }
  @Post('readiness/recompute') recompute(@Req() r: any) { return this.svc.getCoverage(Date.now()); }

  // ── Alerting runtime (admin RBAC ; aucune exposition publique §30) ──
  @Get('alerts') alertList(@Query('state') state?: string, @Query('severity') severity?: string, @Query('type') type?: string) {
    return this.alerts.list({ state, severity, type });
  }
  @Get('alerts/health') alertHealth() { return this.svc.alertHealth(); }
  @Get('alerts/:id') alertGet(@Param('id') id: string) { return this.alerts.get(id); }
  @Post('alerts/:id/ack') alertAck(@Req() r: any, @Param('id') id: string) { return this.alerts.acknowledge(id, r.user?.sub); }
}
