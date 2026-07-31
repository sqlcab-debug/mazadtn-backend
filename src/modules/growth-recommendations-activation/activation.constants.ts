/**
 * Recommendation Activation Shadow — constantes (Sprint G1.3).
 *
 * Branche les premiers CONSOMMATEURS (Smart Alerts, Homepage) sur le Recommendation Core,
 * 100 % SHADOW. Tout OFF par défaut. AUCUN envoi, AUCUN appel externe, AUCUN affichage
 * forcé, AUCUN impact métier. Trace « ce que le moteur AURAIT recommandé ».
 */

/** Flags runtime (app_settings). Tous OFF par défaut (sauf shadowOnly = ON = sécurité). */
export const ACTIVATION_FLAGS = {
  ACTIVATION: 'growth.recommendations.activation.enabled', // master activation
  ALERTS: 'growth.recommendations.alerts.enabled',         // consommation par Smart Alerts
  HOMEPAGE: 'growth.recommendations.homepage.enabled',     // consommation Homepage shadow
  SHADOW_ONLY: 'growth.recommendations.shadowOnly',        // verrou shadow (défaut TRUE)
  EXPOSURE: 'growth.recommendations.exposure.enabled',     // journalisation des expositions
} as const;

// Canal neutre Smart Alerts → activation : défini dans le pont neutre commun.
export { GROWTH_ALERT_MATCHED_CHANNEL } from '../../common/growth-events';
export type { AlertMatchedMessage } from '../../common/growth-events';

/** Contextes d'exposition (d'où vient la recommandation calculée). */
export enum ExposureContext {
  SMART_ALERT = 'smart_alert',
  HOMEPAGE_USER = 'homepage_user',
  HOMEPAGE_ANON = 'homepage_anon',
  ADMIN = 'admin',
}

/** Types de feedback (squelette — pas de boucle d'apprentissage en G1.3). */
export enum FeedbackType {
  VIEWED = 'viewed',
  CLICKED = 'clicked',
  IGNORED = 'ignored',
  SAVED = 'saved',
  BID_STARTED = 'bid_started',
  BID_PLACED = 'bid_placed',
  CONVERTED = 'converted',
}
export const ALL_FEEDBACK_TYPES: string[] = Object.values(FeedbackType);

/** Clés des métriques qualité (Phase 9). */
export const QUALITY_METRICS = [
  'average_score',
  'fallback_rate',
  'empty_recommendation_rate',
  'profile_coverage',
  'alert_match_enriched_rate',
  'top_category_alignment',
  'cache_hit_ratio',
  'explanation_completeness',
] as const;
export type QualityMetricKey = (typeof QUALITY_METRICS)[number];

/** Raisons de fallback explicables (Phase 6). */
export enum FallbackReason {
  NO_PROFILE = 'no_interest_profile',
  ANONYMOUS = 'anonymous_visitor',
  EMPTY_RESULT = 'empty_result',
}
