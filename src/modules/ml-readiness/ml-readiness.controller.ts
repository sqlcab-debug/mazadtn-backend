import { Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { MLReadinessService } from './ml-readiness.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';

/**
 * ML Readiness — endpoints ADMIN (RBAC). MESURE / AUDIT / COMPARE uniquement.
 * Aucune activation production, aucune inférence décisionnelle, aucune dépense.
 * IMPORTANT : il n'existe VOLONTAIREMENT aucun endpoint d'activation ML en production.
 */
@Controller('admin/growth/ml')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class MLReadinessController {
  constructor(private readonly svc: MLReadinessService) {}

  @Get('readiness') readiness() { return this.svc.assessProductionReadiness(); }
  @Post('readiness/recompute') recompute(@Req() r: any) { return this.svc.assessProductionReadiness(r.user?.sub); }
  @Get('use-cases') useCases() { return this.svc.getUseCases(); }
  @Get('registry') registry() { return this.svc.registry(); }
  @Get('evaluations') evaluations(@Query('limit') limit?: string) { return this.svc.listEvaluations(limit ? Number(limit) : 50); }
  @Get('comparison') comparison() { return this.svc.getComparison(); }
  /** Backtest sur données réelles — gated par growth.ml.training.enabled (OFF par défaut). */
  @Post('backtest') backtest(@Req() r: any, @Query('label') label?: string) { return this.svc.runRealBacktest(label || 'LOT_GETS_BIDDER', r.user?.sub); }
}
