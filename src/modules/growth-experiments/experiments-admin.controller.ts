import { Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { MfaEnforcementGuard } from '../security/guards/mfa-enforcement.guard';
import { GrowthGovernanceService, GrowthActor } from '../growth-engine/governance/growth-governance.service';
import { ExperimentService } from './engine/experiment.service';
import { ExperimentsDashboardService } from './dashboard/experiments-dashboard.service';
import { GuardrailsService } from './guardrails/guardrails.service';
import { ExperimentMetricsService } from './metrics/experiment-metrics.service';
import { CreateExperimentDto, RollbackDto, UpdateExperimentDto } from './dto/experiments.dto';

/**
 * Feature Management — API d'administration (`/api/admin/growth/experiments`).
 * Gardes : JwtAuthGuard + RolesGuard (ADMIN/SUPER_ADMIN). Mutations : +MFA + audit.
 * Aucune activation réelle : « start-shadow » démarre en SHADOW. Routes spécifiques avant `:id`.
 */
@Controller('admin/growth/experiments')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class ExperimentsAdminController {
  constructor(
    private readonly experiments: ExperimentService,
    private readonly dashboard: ExperimentsDashboardService,
    private readonly guardrails: GuardrailsService,
    private readonly metrics: ExperimentMetricsService,
    private readonly governance: GrowthGovernanceService,
  ) {}

  private actor(req: any): GrowthActor {
    const u = req.user || {};
    return { sub: u.sub || u.id, role: String(u.role || '').toLowerCase(), email: u.email, ip: req.ip || req.headers?.['x-forwarded-for'] || null };
  }
  private uid(req: any): string { return req.user?.sub || req.user?.id; }

  // ── Lecture ──
  @Get()
  list() { return this.experiments.list(); }

  @Get('dashboard')
  dash() { return this.dashboard.full(); }

  // ── Mutations ──
  @Post()
  @UseGuards(MfaEnforcementGuard)
  async create(@Body() dto: CreateExperimentDto, @Req() req: any) {
    const r = await this.experiments.create(dto as any, this.uid(req));
    await this.governance.record('experiment_create', this.actor(req), r?.id ?? null, { key: dto.key });
    return r;
  }

  @Patch(':id')
  @UseGuards(MfaEnforcementGuard)
  async update(@Param('id') id: string, @Body() dto: UpdateExperimentDto, @Req() req: any) {
    const r = await this.experiments.update(id, dto, this.uid(req));
    await this.governance.record('experiment_update', this.actor(req), id, { ...dto });
    return r;
  }

  @Post(':id/start-shadow')
  @UseGuards(MfaEnforcementGuard)
  async startShadow(@Param('id') id: string, @Req() req: any) {
    const r = await this.experiments.startShadow(id, this.uid(req));
    await this.governance.record('experiment_start_shadow', this.actor(req), id, {});
    return r;
  }

  @Post(':id/pause')
  @UseGuards(MfaEnforcementGuard)
  async pause(@Param('id') id: string, @Req() req: any) {
    const r = await this.experiments.pause(id, this.uid(req));
    await this.governance.record('experiment_pause', this.actor(req), id, {});
    return r;
  }

  @Post(':id/rollback')
  @UseGuards(MfaEnforcementGuard)
  async rollback(@Param('id') id: string, @Body() dto: RollbackDto, @Req() req: any) {
    const r = await this.experiments.rollback(id, dto?.reason || 'manual', this.uid(req));
    await this.governance.record('experiment_rollback', this.actor(req), id, { reason: dto?.reason });
    return r;
  }

  @Post(':id/evaluate-guardrails')
  @UseGuards(MfaEnforcementGuard)
  async evalGuardrails(@Param('id') id: string, @Req() req: any) {
    await this.metrics.compute(id);
    const r = await this.guardrails.evaluate(id, this.uid(req));
    await this.governance.record('experiment_evaluate_guardrails', this.actor(req), id, r);
    return r;
  }

  @Get(':id/results')
  results(@Param('id') id: string) { return this.experiments.results(id); }

  @Get(':id')
  getOne(@Param('id') id: string) { return this.experiments.getOne(id); }
}
