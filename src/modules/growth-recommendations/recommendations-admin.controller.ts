import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { MfaEnforcementGuard } from '../security/guards/mfa-enforcement.guard';
import { GrowthGovernanceService, GrowthActor } from '../growth-engine/governance/growth-governance.service';
import { RecommendationsDashboardService } from './dashboard/recommendations-dashboard.service';
import { RecommendationService } from './engine/recommendation.service';
import { RecommendationWeightsService } from './weights.service';
import { RecoScope } from './growth-recommendations.constants';

/**
 * Recommendation Core — API d'administration (`/api/admin/growth/recommendations`).
 * Gardes : JwtAuthGuard + RolesGuard (ADMIN/SUPER_ADMIN). Mutations : +MFA + audit.
 * Lecture seule pour dashboard. Aucune action externe (shadow).
 *
 * NB : routes spécifiques déclarées AVANT `user/:userId`.
 */
@Controller('admin/growth/recommendations')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class RecommendationsAdminController {
  constructor(
    private readonly dashboard: RecommendationsDashboardService,
    private readonly reco: RecommendationService,
    private readonly weights: RecommendationWeightsService,
    private readonly governance: GrowthGovernanceService,
  ) {}

  private actor(req: any): GrowthActor {
    const u = req.user || {};
    return { sub: u.sub || u.id, role: String(u.role || '').toLowerCase(), email: u.email, ip: req.ip || req.headers?.['x-forwarded-for'] || null };
  }

  @Get()
  overview() {
    return this.dashboard.full();
  }

  @Get('stats')
  async stats() {
    return { engine: this.reco.getStats(), overview: await this.dashboard.overview() };
  }

  @Get('top')
  top() { return this.dashboard.topRecommendations(); }

  @Get('heatmap')
  heatmap() { return this.dashboard.heatmap(); }

  @Get('explanations')
  explanations() { return this.dashboard.explanations(); }

  @Get('compute-time')
  computeTime() { return this.dashboard.computeTime(); }

  @Get('cache')
  cache() { return this.dashboard.cacheHitRatio(); }

  @Get('weights')
  weightsList() { return this.weights.list(); }

  /** Recalcul global (SHADOW, reproductible). MFA + audit. */
  @Post('recalculate')
  @UseGuards(MfaEnforcementGuard)
  async recalculate(@Req() req: any) {
    const r = await this.reco.recalculate();
    this.weights.invalidate();
    await this.governance.record('recommendations_recalculate', this.actor(req), null, r);
    return r;
  }

  /** Replay reproductible d'un utilisateur (snapshot + preuve de reproductibilité). MFA + audit. */
  @Post('replay')
  @UseGuards(MfaEnforcementGuard)
  async replay(@Body() body: { userId?: string; scope?: string }, @Req() req: any) {
    const scope = body?.scope === 'sales' ? RecoScope.SALES : RecoScope.LOTS;
    const r = await this.reco.replay(String(body?.userId || ''), scope);
    await this.governance.record('recommendations_replay', this.actor(req), body?.userId ?? null, r);
    return r;
  }

  /** Recommandations d'un utilisateur (admin) — sous-chemin dédié. */
  @Get('user/:userId')
  userReco(@Param('userId') userId: string) {
    return this.reco.recommend(userId, RecoScope.LOTS);
  }
}
