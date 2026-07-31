import { Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { MfaEnforcementGuard } from '../security/guards/mfa-enforcement.guard';
import { GrowthGovernanceService, GrowthActor } from '../growth-engine/governance/growth-governance.service';
import { SeoService } from './engine/seo.service';
import { SeoDashboardService } from './dashboard/seo-dashboard.service';
import { SeoWeightsService } from './weights.service';

/**
 * SEO Intelligence Engine — API d'administration (`/api/admin/growth/seo`).
 * Gardes : JwtAuthGuard + RolesGuard (ADMIN/SUPER_ADMIN). Mutations : +MFA + audit.
 * Lecture seule pour dashboard. SHADOW — NE PUBLIE RIEN.
 */
@Controller('admin/growth/seo')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class SeoAdminController {
  constructor(
    private readonly seo: SeoService,
    private readonly dashboard: SeoDashboardService,
    private readonly weights: SeoWeightsService,
    private readonly governance: GrowthGovernanceService,
  ) {}

  private actor(req: any): GrowthActor {
    const u = req.user || {};
    return { sub: u.sub || u.id, role: String(u.role || '').toLowerCase(), email: u.email, ip: req.ip || req.headers?.['x-forwarded-for'] || null };
  }

  /** Vue d'ensemble (overview + par type + stats moteur). */
  @Get()
  async overview() {
    return {
      overview: await this.dashboard.overview(),
      byType: await this.dashboard.pagesByType(),
      canonicalCoverage: await this.dashboard.canonicalCoverage(),
      engine: this.seo.getStats(),
    };
  }

  @Get('pages')
  pages(@Query('limit') limit?: string) {
    return this.dashboard.listPages(limit ? parseInt(limit, 10) : 100);
  }

  @Get('top')
  top() { return this.dashboard.topPages(); }

  @Get('sitemaps')
  sitemaps() { return this.dashboard.sitemaps(); }

  @Get('jsonld')
  jsonld() { return this.dashboard.jsonldSample(); }

  @Get('weights')
  weightsList() { return this.weights.list(); }

  @Get('health')
  health() { return this.seo.health(); }

  /** Recalcule et prépare toutes les pages SEO (SHADOW). MFA + audit. */
  @Post('recalculate')
  @UseGuards(MfaEnforcementGuard)
  async recalculate(@Req() req: any) {
    const r = await this.seo.recalculate();
    this.weights.invalidate();
    await this.governance.record('seo_recalculate', this.actor(req), null, r);
    return r;
  }

  /** Replay reproductible (preuve de déterminisme). MFA + audit. */
  @Post('replay')
  @UseGuards(MfaEnforcementGuard)
  async replay(@Req() req: any) {
    const r = await this.seo.replay();
    await this.governance.record('seo_replay', this.actor(req), null, r);
    return r;
  }
}
