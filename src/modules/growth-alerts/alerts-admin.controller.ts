import { Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { MfaEnforcementGuard } from '../security/guards/mfa-enforcement.guard';
import { GrowthGovernanceService, GrowthActor } from '../growth-engine/governance/growth-governance.service';
import { AlertsDashboardService } from './dashboard/alerts-dashboard.service';
import { AlertMatchService } from './engine/alert-match.service';

/**
 * Smart Alerts — API d'administration (`/api/admin/growth/alerts`).
 * Gardes : JwtAuthGuard + RolesGuard (ADMIN/SUPER_ADMIN). Mutations : +MFA + audit.
 * Lecture seule pour dashboard/matches. Aucune action externe (shadow).
 */
@Controller('admin/growth/alerts')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class AlertsAdminController {
  constructor(
    private readonly dashboard: AlertsDashboardService,
    private readonly match: AlertMatchService,
    private readonly governance: GrowthGovernanceService,
  ) {}

  private actor(req: any): GrowthActor {
    const u = req.user || {};
    return { sub: u.sub || u.id, role: String(u.role || '').toLowerCase(), email: u.email, ip: req.ip || req.headers?.['x-forwarded-for'] || null };
  }

  /** Vue agrégée complète du dashboard alertes. */
  @Get()
  overview() {
    return this.dashboard.full();
  }

  /** Stats moteur (compteurs mémoire) + agrégats persistés. */
  @Get('stats')
  async stats() {
    return {
      engine: this.match.getStats(),
      overview: await this.dashboard.overview(),
      byPriority: await this.dashboard.byPriority(),
      byChannel: await this.dashboard.byChannel(),
    };
  }

  /** Matches récents (shadow, sans PII). */
  @Get('matches')
  matches(@Query('limit') limit?: string) {
    return this.dashboard.recentMatches(limit ? parseInt(limit, 10) : 50);
  }

  /** Alertes bloquées / rejetées (consentement / fréquence). */
  @Get('blocked')
  blocked(@Query('limit') limit?: string) {
    return this.dashboard.blocked(limit ? parseInt(limit, 10) : 50);
  }

  /** Fréquences : utilisateurs les plus sollicités (jour). */
  @Get('frequencies')
  frequencies() {
    return this.dashboard.frequencies();
  }

  /** Recalcul manuel des matches contre les lots actifs (SHADOW, idempotent). */
  @Post('recalculate')
  @UseGuards(MfaEnforcementGuard)
  async recalculate(@Req() req: any) {
    const r = await this.match.recalculate();
    await this.governance.record('alerts_recalculate', this.actor(req), null, r);
    return r;
  }
}
