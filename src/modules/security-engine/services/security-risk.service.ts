import { Injectable, Logger } from '@nestjs/common';
import {
  ScoreResult,
  SecurityContext,
  SecurityDecisionResult,
  SecurityDecisionValue,
} from '../dto/security-context';
import { computeScore } from '../security-engine.logic';
import { SecurityRuleService } from './security-rule.service';
import { SecurityDecisionService } from './security-decision.service';
import { SecurityEventService } from './security-event.service';
import { SecurityFeatureFlagService } from './security-feature-flag.service';

/**
 * SPRINT 3 — Orchestrateur du Risk Scoring Engine V1 (MONITOR ONLY).
 *
 * `evaluateSecurityContext()` : score → décision → journalisation → retour.
 * NE BLOQUE JAMAIS (monitor-only), NE LÈVE JAMAIS (fail-open). Utilisable plus
 * tard par les guards (Sprint 6) SANS changer les réponses API.
 */
@Injectable()
export class SecurityRiskService {
  private readonly logger = new Logger(SecurityRiskService.name);

  constructor(
    private readonly ruleService: SecurityRuleService,
    private readonly decisionService: SecurityDecisionService,
    private readonly eventService: SecurityEventService,
    private readonly flagService: SecurityFeatureFlagService,
  ) {}

  /** Calcule le score + règles déclenchées pour un contexte. */
  async score(context: SecurityContext): Promise<ScoreResult> {
    const rules = await this.ruleService.getActiveRules(context.route);
    return computeScore(context, rules);
  }

  private noop(context: SecurityContext, reason: string): SecurityDecisionResult {
    return {
      score: 0,
      decision: SecurityDecisionValue.ALLOW,
      enforcementEnabled: false,
      monitorOnly: true,
      triggeredRules: [],
      reason,
    };
  }

  /**
   * Évalue un contexte sécurité. Retourne une décision explicable.
   * En V1 : monitorOnly toujours vrai → aucun blocage, réponses API inchangées.
   */
  async evaluateSecurityContext(context: SecurityContext): Promise<SecurityDecisionResult> {
    try {
      const monitorEnabled = await this.flagService.isEnabled('security.monitor.enabled');
      if (!monitorEnabled) {
        // Moteur désactivé : aucune action, aucun enregistrement.
        return this.noop(context, 'monitor disabled');
      }

      const { score, triggeredRules } = await this.score(context);
      const decided = await this.decisionService.decide(score, context);

      const result: SecurityDecisionResult = {
        score,
        decision: decided.decision,
        enforcementEnabled: decided.enforcementEnabled,
        monitorOnly: decided.monitorOnly,
        triggeredRules,
        reason: decided.reason,
      };

      // Journalisation best-effort — n'interrompt jamais le flux.
      await this.eventService.record(result, context);

      return result;
    } catch (e: any) {
      // Fail-open : toute erreur du moteur laisse passer le flux métier.
      this.logger.error(`evaluateSecurityContext fail-open (non bloquant) : ${e?.message}`);
      return this.noop(context, 'engine error (fail-open)');
    }
  }
}
