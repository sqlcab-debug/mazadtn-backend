/**
 * SPRINT 3 — Logique PURE du Risk Scoring Engine V1 (MONITOR ONLY).
 *
 * Aucune dépendance NestJS / DB → testable sans base. Sépare strictement :
 *   - calcul du score   (computeScore)
 *   - décision          (decideFromScore)
 *   - orchestration     (evaluateContextPure : score → décision → journalisation best-effort)
 *
 * INVARIANT V1 : `enforcementEnabled` n'est vrai QUE si le master flag enforcement
 * ET le seuil sont activés. Les seeds (Sprint 2) ont tout à false → monitorOnly
 * toujours vrai → AUCUN blocage. La journalisation ne fait JAMAIS échouer le flux.
 */
import { isBailiffRole } from '../../common/auth/role-aliases';
import {
  ScoreResult,
  SecurityContext,
  SecurityDecisionResult,
  SecurityDecisionValue,
  TriggeredRule,
} from './dto/security-context';

/** Règle active telle que chargée depuis `security_risk_rules` (forme minimale). */
export interface ActiveRule {
  code: string;
  scoreValue: number;
  enabled: boolean;
  severity?: string;
  category?: string;
}

/** Seuil actif tel que chargé depuis `security_decision_thresholds`. */
export interface ActiveThreshold {
  decision: string;
  minScore: number;
  maxScore: number | null;
  enabled: boolean;
  enforcementEnabled: boolean;
}

/** Compte considéré « récent » en deçà de ce nombre de jours. */
export const ACCOUNT_RECENT_DAYS = 7;

const ADMIN_ROLES = new Set([
  'admin',
  'super_admin',
  'superadmin',
  'administrator',
]);

export function isAdminRole(raw?: string | null): boolean {
  return ADMIN_ROLES.has(String(raw || '').toLowerCase());
}

/** Heuristique légère de User-Agent suspect (overridable via metadata.suspiciousUserAgent). */
export function isSuspiciousUserAgent(ua?: string | null): boolean {
  if (!ua || ua.trim() === '') return true; // UA absent = suspect
  return /(curl|wget|python-requests|httpclient|scrapy|bot|headless|phantom|axios\/)/i.test(ua);
}

/**
 * Registre des prédicats : code de règle → « cette règle se déclenche-t-elle ? ».
 * Le SCORE provient de la config DB (configurable) ; la CONDITION de déclenchement
 * est ici (code). Une règle dont le code est inconnu ne se déclenche jamais.
 */
export const RULE_PREDICATES: Record<string, (ctx: SecurityContext) => boolean> = {
  VPN_DETECTED: (c) => c.isVpn === true,
  PROXY_DETECTED: (c) => c.isProxy === true,
  TOR_DETECTED: (c) => c.isTor === true,
  DATACENTER_IP: (c) => c.isDatacenter === true,
  UNUSUAL_COUNTRY: (c) => c.metadata?.unusualCountry === true,
  SUSPICIOUS_USER_AGENT: (c) =>
    c.metadata?.suspiciousUserAgent === true || isSuspiciousUserAgent(c.userAgent),
  LOGIN_FAILURES_5_10MIN: (c) => (c.failedLoginCount ?? 0) >= 5,
  API_RATE_20_PER_MIN: (c) => (c.apiCallCount ?? 0) >= 20,
  NEW_ACCOUNT: (c) => c.accountAgeDays != null && c.accountAgeDays < ACCOUNT_RECENT_DAYS,
  EMAIL_NOT_VERIFIED: (c) => c.emailVerified === false,
  PHONE_NOT_VERIFIED: (c) => c.phoneVerified === false,
  KYC_NOT_VALIDATED: (c) =>
    c.kycStatus != null && String(c.kycStatus).toLowerCase() !== 'validated',
  ADMIN_WITHOUT_MFA: (c) => isAdminRole(c.role) && c.mfaEnabled === false,
  HUISSIER_WITHOUT_MFA: (c) => isBailiffRole(c.role) && c.mfaEnabled === false,
  MULTI_ACCOUNT_SAME_IP: (c) => c.suspectedMultiAccount === true,
  COLLUSION_INDICATOR: (c) => c.suspectedCollusion === true,
};

/**
 * Calcule le score : somme des `scoreValue` des règles ACTIVÉES dont le prédicat
 * se déclenche. Les règles désactivées (`enabled=false`) ou à code inconnu sont
 * ignorées.
 */
export function computeScore(context: SecurityContext, rules: ActiveRule[]): ScoreResult {
  const triggeredRules: TriggeredRule[] = [];
  let score = 0;
  for (const rule of rules || []) {
    if (!rule || rule.enabled === false) continue;
    const predicate = RULE_PREDICATES[rule.code];
    if (!predicate) continue; // code inconnu → ne se déclenche jamais
    if (predicate(context)) {
      score += Number(rule.scoreValue) || 0;
      triggeredRules.push({
        code: rule.code,
        scoreValue: Number(rule.scoreValue) || 0,
        severity: rule.severity,
        category: rule.category,
      });
    }
  }
  return { score, triggeredRules };
}

export interface DecideOptions {
  /** Master flag `security.enforcement.enabled`. False en V1 → jamais bloquant. */
  enforcementMaster?: boolean;
  /** Sujet whitelisté → décision forcée ALLOW (compat future). */
  whitelisted?: boolean;
}

/**
 * Convertit un score en décision via les seuils ACTIVÉS. Les seuils désactivés
 * sont ignorés. Aucune correspondance → ALLOW. `enforcementEnabled` n'est vrai
 * que si le master flag ET le seuil l'autorisent (jamais en V1).
 */
export function decideFromScore(
  score: number,
  thresholds: ActiveThreshold[],
  opts: DecideOptions = {},
): { decision: string; enforcementEnabled: boolean; monitorOnly: boolean; reason: string } {
  if (opts.whitelisted) {
    return {
      decision: SecurityDecisionValue.ALLOW,
      enforcementEnabled: false,
      monitorOnly: true,
      reason: 'whitelisted',
    };
  }

  const active = (thresholds || []).filter((t) => t && t.enabled !== false);
  // Cherche le seuil dont la plage contient le score ; en cas de chevauchement,
  // on retient le plus spécifique (min_score le plus élevé).
  let match: ActiveThreshold | null = null;
  for (const t of active) {
    const inRange =
      score >= t.minScore && (t.maxScore == null || score <= t.maxScore);
    if (inRange && (match === null || t.minScore > match.minScore)) {
      match = t;
    }
  }

  if (!match) {
    return {
      decision: SecurityDecisionValue.ALLOW,
      enforcementEnabled: false,
      monitorOnly: true,
      reason: `score=${score} → aucun seuil → ALLOW`,
    };
  }

  const enforcementEnabled = opts.enforcementMaster === true && match.enforcementEnabled === true;
  return {
    decision: match.decision,
    enforcementEnabled,
    monitorOnly: !enforcementEnabled,
    reason: `score=${score} → ${match.decision}`,
  };
}

export interface EvaluateParams {
  rules: ActiveRule[];
  thresholds: ActiveThreshold[];
  enforcementMaster?: boolean;
  /** Journalisation best-effort (event + decision). NE DOIT JAMAIS faire échouer le flux. */
  record?: (result: SecurityDecisionResult, context: SecurityContext) => void | Promise<void>;
}

/**
 * Orchestration PURE : score → décision → journalisation best-effort. Ne lève
 * JAMAIS d'exception (fail-open). Retourne toujours une décision exploitable ;
 * en V1, monitorOnly=true → ne bloque jamais.
 */
export async function evaluateContextPure(
  context: SecurityContext,
  params: EvaluateParams,
): Promise<SecurityDecisionResult> {
  const { score, triggeredRules } = computeScore(context, params.rules);
  const decided = decideFromScore(score, params.thresholds, {
    enforcementMaster: params.enforcementMaster,
    whitelisted: context.whitelisted === true,
  });

  const result: SecurityDecisionResult = {
    score,
    decision: decided.decision,
    enforcementEnabled: decided.enforcementEnabled,
    monitorOnly: decided.monitorOnly,
    triggeredRules,
    reason: decided.reason,
  };

  // Journalisation best-effort — un échec d'écriture NE casse PAS le flux.
  if (params.record) {
    try {
      await params.record(result, context);
    } catch {
      /* swallow : monitor-only, jamais bloquant */
    }
  }

  return result;
}
