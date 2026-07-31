import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SecurityEvent } from './entities/security-event.entity';
import { SecurityDecision } from './entities/security-decision.entity';
import { SecurityRiskRule } from './entities/security-risk-rule.entity';
import { SecurityDecisionThreshold } from './entities/security-decision-threshold.entity';
import { SecurityFeatureFlag } from './entities/security-feature-flag.entity';
import { SecurityRuleService } from './services/security-rule.service';
import { SecurityThresholdService } from './services/security-threshold.service';
import { SecurityFeatureFlagService } from './services/security-feature-flag.service';
import { SecurityEventService } from './services/security-event.service';
import { SecurityDecisionService } from './services/security-decision.service';
import { SecurityRiskService } from './services/security-risk.service';
import { SecurityContextBuilder } from './security-context.builder';
import { SecurityRiskGuard } from './security-risk.guard';

/**
 * SPRINT 3 — Risk Scoring Engine V1 (MONITOR ONLY).
 * SPRINT 6 — branché : SecurityContextBuilder + SecurityRiskGuard (GLOBAL, monitor-only).
 *
 * Le SecurityRiskGuard est enregistré en APP_GUARD : il s'exécute sur chaque requête
 * mais NE FAIT RIEN sauf si `security.guard.enabled` + `security.guard.<route>.enabled`
 * sont actifs (tous OFF par défaut → inerte). Il retourne TOUJOURS true (jamais de blocage).
 *
 * NB : en DEV (`synchronize=true`), l'import de ce module synchronise les 5 entités
 * security_* (déjà créées par les migrations Sprint 2, donc no-op). En PROD
 * `synchronize=false` → aucun effet de schéma.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      SecurityEvent,
      SecurityDecision,
      SecurityRiskRule,
      SecurityDecisionThreshold,
      SecurityFeatureFlag,
    ]),
  ],
  providers: [
    SecurityRuleService,
    SecurityThresholdService,
    SecurityFeatureFlagService,
    SecurityEventService,
    SecurityDecisionService,
    SecurityRiskService,
    SecurityContextBuilder,
    SecurityRiskGuard,
    // SPRINT 6 — guard global monitor-only (inerte tant que les flags sont OFF).
    { provide: APP_GUARD, useClass: SecurityRiskGuard },
  ],
  exports: [
    SecurityRiskService,
    SecurityFeatureFlagService,
    SecurityContextBuilder,
    SecurityRiskGuard,
  ],
})
export class SecurityEngineModule {}
