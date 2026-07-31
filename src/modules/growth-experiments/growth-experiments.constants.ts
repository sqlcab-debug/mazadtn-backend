/**
 * Experimentation & Feature Management Platform — constantes (Sprint G1.4A).
 *
 * COUCHE OFFICIELLE d'activation progressive : A/B testing, rollout progressif, canary,
 * kill-switch, rollback automatique, ciblage d'audience, métriques, guard rails.
 * 100 % ADDITIF, gaté OFF, AUCUNE expérimentation active à la fin du sprint, AUCUN
 * changement visible, AUCUN appel externe, AUCUNE modif métier. Décisions déterministes
 * et auditables. Ne modifie AUCUN moteur existant.
 */

/** Flag runtime maître de la plateforme (app_settings). Défaut OFF. */
export const EXPERIMENTS_FLAG = 'growth.experiments.enabled';

/** États d'une expérimentation (Phase 3). */
export enum ExperimentStatus {
  DRAFT = 'draft',
  SCHEDULED = 'scheduled',
  RUNNING = 'running',       // « running » = actif EN SHADOW (aucune activation réelle)
  PAUSED = 'paused',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
}

/** Transitions autorisées de la machine d'état. */
export const STATUS_TRANSITIONS: Record<ExperimentStatus, ExperimentStatus[]> = {
  [ExperimentStatus.DRAFT]: [ExperimentStatus.SCHEDULED, ExperimentStatus.RUNNING, ExperimentStatus.CANCELLED],
  [ExperimentStatus.SCHEDULED]: [ExperimentStatus.RUNNING, ExperimentStatus.CANCELLED],
  [ExperimentStatus.RUNNING]: [ExperimentStatus.PAUSED, ExperimentStatus.COMPLETED, ExperimentStatus.CANCELLED],
  [ExperimentStatus.PAUSED]: [ExperimentStatus.RUNNING, ExperimentStatus.COMPLETED, ExperimentStatus.CANCELLED],
  [ExperimentStatus.COMPLETED]: [],
  [ExperimentStatus.CANCELLED]: [],
};

/** Types d'audience (Phase 4). */
export enum AudienceType {
  ALL = 'all',
  NEW_USERS = 'new_users',
  ACTIVE_BUYERS = 'active_buyers',
  ACTIVE_SELLERS = 'active_sellers',
  ANONYMOUS = 'anonymous',
  SEGMENT = 'segment',
  COUNTRY = 'country',
  LANGUAGE = 'language',
  DEVICE = 'device',
  REGION = 'region',
}
export const ALL_AUDIENCE_TYPES: string[] = Object.values(AudienceType);

/** Paliers de trafic autorisés (Phase 5). */
export const TRAFFIC_STEPS = [1, 5, 10, 20, 50, 100];

/** Métriques d'expérimentation (Phase 7) — internes uniquement. */
export const EXPERIMENT_METRICS = [
  'exposure', 'ctr', 'conversion', 'bounce', 'revenue',
  'avg_bid', 'avg_session', 'error_rate', 'latency',
] as const;
export type ExperimentMetricKey = (typeof EXPERIMENT_METRICS)[number];

/** Métriques surveillées par les guard rails (Phase 6). */
export const GUARDRAIL_METRICS = ['error_rate', 'latency', 'conversion', 'bids', 'payment', 'ctr'] as const;
export type GuardrailMetric = (typeof GUARDRAIL_METRICS)[number];

/** Direction du seuil : déclenche si la valeur est au-dessus / en-dessous. */
export enum GuardrailDirection {
  ABOVE = 'above',
  BELOW = 'below',
}

/** Action en cas de dépassement de seuil. */
export enum GuardrailAction {
  ROLLBACK = 'rollback', // → pause + rollback automatique
  PAUSE = 'pause',
}

/** Variante de contrôle par défaut. */
export const CONTROL_VARIANT = 'control';

/** Résolution du sujet (déterminisme du split). */
export interface SubjectContext {
  userId?: string | null;
  anonId?: string | null;
  email?: string | null;   // G2.3 — whitelist testeurs internes
  role?: string | null;    // G2.3 — rôle (ex. internal_tester)
  isNewUser?: boolean;
  isBuyer?: boolean;
  isSeller?: boolean;
  country?: string | null;
  language?: string | null;
  device?: string | null;
  region?: string | null;
  segments?: string[];
}

export function subjectKey(ctx: SubjectContext): string {
  return String(ctx?.userId || ctx?.anonId || 'anon');
}
