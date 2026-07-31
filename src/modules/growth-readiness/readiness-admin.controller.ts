import { Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { MfaEnforcementGuard } from '../security/guards/mfa-enforcement.guard';
import { GrowthGovernanceService, GrowthActor } from '../growth-engine/governance/growth-governance.service';
import { ReadinessService } from './readiness.service';
import { PipelineValidationService } from './pipeline-validation.service';
import { CanaryPolicyService } from './canary-policy.service';
import { RollbackDrillService } from './rollback-drill.service';
import { OperationsService } from './operations.service';

/**
 * Production Readiness — API d'administration (`/api/admin/growth/readiness`).
 * Gardes : JwtAuthGuard + RolesGuard (ADMIN/SUPER_ADMIN). Mutations : +MFA + audit.
 * LECTURE SEULE (sauf drill, isolé). Aucun impact sur les utilisateurs publics.
 */
@Controller('admin/growth/readiness')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class ReadinessAdminController {
  constructor(
    private readonly readiness: ReadinessService,
    private readonly pipeline: PipelineValidationService,
    private readonly policy: CanaryPolicyService,
    private readonly drill: RollbackDrillService,
    private readonly operations: OperationsService,
    private readonly governance: GrowthGovernanceService,
  ) {}

  private actor(req: any): GrowthActor {
    const u = req.user || {};
    return { sub: u.sub || u.id, role: String(u.role || '').toLowerCase(), email: u.email, ip: req.ip || req.headers?.['x-forwarded-for'] || null };
  }

  /** Rapport de Production Readiness + verdict (READY/WARNING/BLOCKED + GO/NO_GO). */
  @Get()
  async report() {
    return {
      readiness: await this.readiness.report(),
      policy: await this.policy.current('homepage_recommended'),
    };
  }

  @Get('pipeline')
  pipeline_() { return this.pipeline.validate(); }

  @Get('checklist')
  checklist() { return this.readiness.checklist(); }

  @Get('policy')
  async policyView(@Query('feature') feature?: string) {
    return { current: await this.policy.current(feature || 'homepage_recommended'), policies: this.policy.list() };
  }

  /** Rollback drill chronométré (expérience isolée). MFA + audit. */
  @Post('rollback-drill')
  @UseGuards(MfaEnforcementGuard)
  async rollbackDrill(@Req() req: any, @Query('cycles') cycles?: string) {
    const r = await this.drill.run(cycles ? parseInt(cycles, 10) : 2, this.actor(req));
    await this.governance.record('readiness_rollback_drill', this.actor(req), null, r?.summary || {});
    return r;
  }

  // ─── G3.0 — Growth Operations (mode, KPI, observabilité) + Canary Readiness ───
  @Get('canary')
  canary() { return this.operations.canaryReadiness(); }

  @Get('operations')
  operationsOverview() { return this.operations.overview(); }

  @Get('operations/kpi')
  async operationsKpi(@Query('days') days?: string) {
    const d = days ? parseInt(days, 10) : 7;
    return { kpis: await this.operations.kpis(d), popularity: await this.operations.popularity(d) };
  }

  @Get('operations/timeline')
  operationsTimeline(@Query('limit') limit?: string) {
    return this.operations.timeline(limit ? parseInt(limit, 10) : 40);
  }

  @Get('operations/recent')
  operationsRecent(@Query('limit') limit?: string) {
    return this.operations.recent(limit ? parseInt(limit, 10) : 15);
  }
}
