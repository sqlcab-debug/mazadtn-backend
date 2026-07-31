import { Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { MfaEnforcementGuard } from '../security/guards/mfa-enforcement.guard';
import { GrowthGovernanceService, GrowthActor } from '../growth-engine/governance/growth-governance.service';
import { InterestsDashboardService } from './dashboard/interests-dashboard.service';
import { InterestScoreService } from './engine/interest-score.service';
import { WeightsService } from './weights.service';

/**
 * Interest Graph — API d'administration (`/api/admin/growth/interests`).
 * Gardes : JwtAuthGuard + RolesGuard (ADMIN/SUPER_ADMIN). Mutations : +MFA + audit.
 * Lecture seule pour dashboard/profils. Aucune action externe (shadow).
 *
 * NB : les routes spécifiques sont déclarées AVANT `:userId` (résolution par ordre).
 */
@Controller('admin/growth/interests')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class InterestsAdminController {
  constructor(
    private readonly dashboard: InterestsDashboardService,
    private readonly scores: InterestScoreService,
    private readonly weights: WeightsService,
    private readonly governance: GrowthGovernanceService,
  ) {}

  private actor(req: any): GrowthActor {
    const u = req.user || {};
    return { sub: u.sub || u.id, role: String(u.role || '').toLowerCase(), email: u.email, ip: req.ip || req.headers?.['x-forwarded-for'] || null };
  }

  /** Dashboard agrégé. */
  @Get()
  overview() {
    return this.dashboard.full();
  }

  /** Stats moteur + overview. */
  @Get('stats')
  async stats() {
    return { engine: this.scores.getStats(), overview: await this.dashboard.overview() };
  }

  @Get('heatmap')
  heatmap() { return this.dashboard.heatmap(); }

  @Get('evolution')
  evolution(@Query('days') days?: string) { return this.dashboard.evolution(days ? parseInt(days, 10) : 30); }

  @Get('segments')
  segments() { return this.dashboard.segmentsGenerated(); }

  @Get('stale')
  stale() { return this.dashboard.staleProfiles(); }

  @Get('without-profile')
  withoutProfile() { return this.dashboard.usersWithoutProfile(); }

  @Get('weights')
  weightsList() { return this.weights.list(); }

  /** Recalcul global (SHADOW, reproductible, idempotent). MFA + audit. */
  @Post('recalculate')
  @UseGuards(MfaEnforcementGuard)
  async recalculate(@Req() req: any) {
    const r = await this.scores.recalculateAll();
    this.weights.invalidate();
    await this.governance.record('interests_recalculate', this.actor(req), null, r);
    return r;
  }

  /** Recalcul d'un utilisateur précis. MFA + audit. */
  @Post(':userId/recalculate')
  @UseGuards(MfaEnforcementGuard)
  async recalculateUser(@Param('userId') userId: string, @Req() req: any) {
    const r = await this.scores.recalculateUser(userId);
    await this.governance.record('interests_recalculate_user', this.actor(req), userId, r);
    return r;
  }

  /** Profil d'intérêt d'un utilisateur (déclaré en DERNIER — route paramétrée). */
  @Get(':userId')
  userProfile(@Param('userId') userId: string) {
    return this.dashboard.userProfile(userId);
  }
}
