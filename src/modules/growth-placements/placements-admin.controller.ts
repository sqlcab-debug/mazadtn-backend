import { Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { MfaEnforcementGuard } from '../security/guards/mfa-enforcement.guard';
import { GrowthGovernanceService, GrowthActor } from '../growth-engine/governance/growth-governance.service';
import { PlacementService } from './engine/placement.service';
import { PlacementTelemetryService } from './engine/placement-telemetry.service';
import { PlacementsDashboardService } from './dashboard/placements-dashboard.service';

/**
 * Placement Engine — API d'administration (`/api/admin/growth/placements`).
 * Gardes : JwtAuthGuard + RolesGuard (ADMIN/SUPER_ADMIN). Mutations : +MFA + audit.
 * Lecture seule pour dashboard. SHADOW.
 */
@Controller('admin/growth/placements')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class PlacementsAdminController {
  constructor(
    private readonly placement: PlacementService,
    private readonly telemetry: PlacementTelemetryService,
    private readonly dashboard: PlacementsDashboardService,
    private readonly governance: GrowthGovernanceService,
  ) {}

  private actor(req: any): GrowthActor {
    const u = req.user || {};
    return { sub: u.sub || u.id, role: String(u.role || '').toLowerCase(), email: u.email, ip: req.ip || req.headers?.['x-forwarded-for'] || null };
  }

  @Get()
  async overview() {
    return {
      placements: await this.placement.list(),
      dashboard: await this.dashboard.full(),
      engine: this.placement.getStats(),
    };
  }

  @Get('history')
  history(@Query('limit') limit?: string) {
    return this.dashboard.recentHistory(limit ? parseInt(limit, 10) : 50);
  }

  /** Homepage Personalization : synthèse télémétrie (coverage/CTR/latence/fallback). */
  @Get('homepage')
  async homepage() {
    const placements = await this.placement.list();
    const def = placements.find((p: any) => p.key === 'homepage.recommended');
    return {
      placement: def || { key: 'homepage.recommended', feature_key: 'homepage_recommended' },
      telemetry: await this.telemetry.summary('homepage.recommended'),
      recent: await this.telemetry.recent('homepage.recommended'),
    };
  }

  /** Aperçu shadow d'un placement (résolution anonyme, sans persistance visible). */
  @Get('preview')
  preview(@Query('key') key?: string) {
    return this.placement.resolve(key || 'homepage.recommended', {});
  }

  /** Recalcul shadow de tous les placements (mode anonyme). MFA + audit. */
  @Post('recalculate')
  @UseGuards(MfaEnforcementGuard)
  async recalculate(@Req() req: any) {
    const r = await this.placement.recalculate();
    await this.governance.record('placements_recalculate', this.actor(req), null, r);
    return r;
  }
}
