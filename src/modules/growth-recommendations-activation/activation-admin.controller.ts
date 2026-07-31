import { Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { MfaEnforcementGuard } from '../security/guards/mfa-enforcement.guard';
import { GrowthGovernanceService, GrowthActor } from '../growth-engine/governance/growth-governance.service';
import { ActivationDashboardService } from './activation-dashboard.service';
import { QualityMetricsService } from './quality-metrics.service';
import { RecommendationHomepageShadowService } from './homepage-shadow.service';
import { AlertsShadowConsumerService } from './alerts-shadow-consumer.service';
import { FeedbackService } from './feedback.service';

/**
 * Activation — API d'administration shadow (`/api/admin/growth/recommendations/*`).
 * Gardes : JwtAuthGuard + RolesGuard (ADMIN/SUPER_ADMIN). Mutations : +MFA + audit.
 * Cohabite avec le contrôleur admin du Recommendation Core (chemins distincts).
 */
@Controller('admin/growth/recommendations')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class ActivationAdminController {
  constructor(
    private readonly dashboard: ActivationDashboardService,
    private readonly quality: QualityMetricsService,
    private readonly homepage: RecommendationHomepageShadowService,
    private readonly alertsConsumer: AlertsShadowConsumerService,
    private readonly feedback: FeedbackService,
    private readonly governance: GrowthGovernanceService,
  ) {}

  private actor(req: any): GrowthActor {
    const u = req.user || {};
    return { sub: u.sub || u.id, role: String(u.role || '').toLowerCase(), email: u.email, ip: req.ip || req.headers?.['x-forwarded-for'] || null };
  }

  // ── Homepage shadow stats ──
  @Get('homepage-shadow/stats')
  homepageStats() {
    return this.homepage.getStats();
  }

  // ── Dashboard activation ──
  @Get('activation/overview')
  async overview() {
    return {
      ...(await this.dashboard.overview()),
      consumers: { alerts: this.alertsConsumer.getStats(), homepage: this.homepage.getStats(), feedback: this.feedback.getStats() },
      usersWithoutProfile: await this.dashboard.usersWithoutProfile(),
    };
  }

  @Get('activation/exposures')
  exposures() { return this.dashboard.exposures(); }

  @Get('activation/decisions')
  decisions() { return this.dashboard.decisions(); }

  @Get('activation/feedback')
  feedbackAgg() { return this.dashboard.feedback(); }

  @Get('activation/quality')
  async qualityView() {
    return { latest: await this.quality.latest() };
  }

  @Get('activation/score-distribution')
  scoreDistribution() { return this.dashboard.scoreDistribution(); }

  @Get('activation/alerts-enriched')
  alertsEnriched() { return this.dashboard.alertsEnriched(); }

  /** Recalcule et persiste les métriques qualité. MFA + audit. */
  @Post('activation/quality/recompute')
  @UseGuards(MfaEnforcementGuard)
  async recomputeQuality(@Req() req: any) {
    const metrics = await this.quality.compute();
    await this.governance.record('reco_quality_recompute', this.actor(req), null, metrics);
    return metrics;
  }
}
