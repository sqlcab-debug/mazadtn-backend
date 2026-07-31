/**
 * SPRINT 3 — Contexte sécurité interne (DTO) consommé par le Risk Scoring Engine.
 * Tous les champs sont optionnels (collecte best-effort, fail-open). La PII (ip,
 * userAgent) est hachée/masquée AVANT persistance par SecurityEventService.
 */
export interface SecurityContext {
  userId?: string | null;
  role?: string | null;
  ip?: string | null;
  route: string;
  method: string;
  userAgent?: string | null;
  country?: string | null;
  isVpn?: boolean | null;
  isProxy?: boolean | null;
  isTor?: boolean | null;
  isDatacenter?: boolean | null;
  failedLoginCount?: number | null;
  apiCallCount?: number | null;
  accountAgeDays?: number | null;
  emailVerified?: boolean | null;
  phoneVerified?: boolean | null;
  kycStatus?: string | null;
  mfaEnabled?: boolean | null;
  suspectedMultiAccount?: boolean | null;
  suspectedCollusion?: boolean | null;
  /** Compat future (Sprint 7+) : sujet whitelisté → décision forcée ALLOW. */
  whitelisted?: boolean | null;
  /** Compat future (Sprint 7+) : sujet blocklisté (jamais bloquant en V1 monitor). */
  blocked?: boolean | null;
  metadata?: Record<string, any> | null;
}

/** Les 7 décisions du moteur. TEMP_BLOCK_ENFORCED jamais émise automatiquement en V1. */
export enum SecurityDecisionValue {
  ALLOW = 'ALLOW',
  LOG_ONLY = 'LOG_ONLY',
  TURNSTILE = 'TURNSTILE',
  MFA_STEP_UP = 'MFA_STEP_UP',
  REVIEW_REQUIRED = 'REVIEW_REQUIRED',
  TEMP_BLOCK_REVIEW = 'TEMP_BLOCK_REVIEW',
  TEMP_BLOCK_ENFORCED = 'TEMP_BLOCK_ENFORCED',
}

export interface TriggeredRule {
  code: string;
  scoreValue: number;
  severity?: string;
  category?: string;
}

export interface ScoreResult {
  score: number;
  triggeredRules: TriggeredRule[];
}

export interface SecurityDecisionResult {
  score: number;
  decision: string;
  enforcementEnabled: boolean;
  monitorOnly: boolean;
  triggeredRules: TriggeredRule[];
  reason: string;
}
