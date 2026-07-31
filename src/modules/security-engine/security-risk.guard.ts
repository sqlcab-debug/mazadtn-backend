import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { SecurityContextBuilder } from './security-context.builder';
import { SecurityRiskService } from './services/security-risk.service';
import { SecurityFeatureFlagService } from './services/security-feature-flag.service';

/**
 * SPRINT 6 — SecurityRiskGuard (MONITOR ONLY).
 *
 * Guard GLOBAL qui, sur les routes ciblées ET si les feature flags sont actifs :
 *   1) construit le contexte, 2) score + journalise (event + decision) en arrière-plan.
 *
 * INVARIANTS :
 *   - retourne TOUJOURS `true` (jamais 401/403, jamais de blocage) ;
 *   - fail-open total (toute erreur → laisse passer) ;
 *   - fire-and-forget : l'évaluation/journalisation N'AJOUTE PAS de latence à la réponse ;
 *   - n'agit que si `security.guard.enabled` ET `security.guard.<route>.enabled` sont ON
 *     (tous OFF par défaut → guard inerte).
 */
export type GuardRouteKey =
  | 'auth'
  | 'bid'
  | 'payment'
  | 'admin'
  | 'huissier'
  | 'supervisor';

@Injectable()
export class SecurityRiskGuard implements CanActivate {
  private readonly logger = new Logger(SecurityRiskGuard.name);

  constructor(
    private readonly builder: SecurityContextBuilder,
    private readonly riskService: SecurityRiskService,
    private readonly flags: SecurityFeatureFlagService,
  ) {}

  /** Mappe la requête vers une clé de route surveillée (POST uniquement), sinon null. */
  matchRoute(req: any): GuardRouteKey | null {
    const method = String(req?.method || '').toUpperCase();
    if (method !== 'POST') return null;
    const url = String(req?.originalUrl || req?.url || '').split('?')[0];
    if (/\/auth\/(login|register)\b/.test(url)) return 'auth';
    if (/\/bids\b/.test(url) || /\/auctions\/[^/]+\/bid\b/.test(url)) return 'bid';
    if (/\/payments\b/.test(url)) return 'payment';
    if (/\/admin\//.test(url)) return 'admin';
    if (/\/(huissier|bailiff)\//.test(url)) return 'huissier';
    if (/\/(supervisor|supervisors)\//.test(url)) return 'supervisor';
    return null;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    try {
      const req = context.switchToHttp().getRequest();
      const routeKey = this.matchRoute(req);
      if (!routeKey) return true; // route non surveillée → aucun impact

      // Flags (cache en mémoire, défaut sûr OFF) — guard inerte si désactivé.
      if (!(await this.flags.isEnabled('security.guard.enabled'))) return true;
      if (!(await this.flags.isEnabled(`security.guard.${routeKey}.enabled`))) return true;

      const ctx = this.builder.build(req);
      // MONITOR ONLY — fire-and-forget : score + log en arrière-plan, jamais bloquant,
      // n'ajoute pas de latence à la réponse. evaluateSecurityContext ne lève jamais.
      void this.riskService
        .evaluateSecurityContext(ctx)
        .catch((e) => this.logger.warn(`guard eval non bloquant: ${e?.message}`));
    } catch (e: any) {
      // Fail-open absolu.
      this.logger.warn(`SecurityRiskGuard fail-open: ${e?.message}`);
    }
    return true; // TOUJOURS
  }
}
