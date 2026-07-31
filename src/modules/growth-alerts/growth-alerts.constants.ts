/**
 * Smart Alerts Engine — constantes (Sprint G1.1).
 *
 * 100 % ADDITIF, gaté OFF, SHADOW / Monitor-Only. AUCUN envoi réel.
 * Le moteur calcule uniquement : qui / pourquoi / quand / quel canal / quelle priorité.
 */

/** Flag runtime maître du Smart Alerts Engine (app_settings). Défaut OFF. */
export const ALERTS_FLAG = 'growth.alerts.enabled';

/** Priorités d'alerte (du plus urgent au moins urgent). */
export enum AlertPriority {
  P0 = 'P0', // critique : enchère dépassée, paiement, fin de vente
  P1 = 'P1', // important : nouvelle vente correspondant à une règle
  P2 = 'P2', // utile : activité / nouvelle catégorie
  P3 = 'P3', // passif : onboarding / newsletter
}

/** Canaux de diffusion (recommandés seulement — AUCUN envoi en G1.1). */
export enum AlertChannel {
  EMAIL = 'email',
  SMS = 'sms',
  WHATSAPP = 'whatsapp',
  PUSH = 'push',
}

/** Fenêtres de frequency capping. */
export enum FrequencyWindow {
  HOUR = 'hour',
  DAY = 'day',
  WEEK = 'week',
  MONTH = 'month',
}

/** Types de règles configurables (Phase 3). */
export enum AlertRuleType {
  CATEGORY = 'category',
  BRAND = 'brand',
  MODEL = 'model',
  CITY = 'city',
  PRICE_MIN = 'price_min',
  PRICE_MAX = 'price_max',
  SELLER = 'seller',
  BAILIFF = 'bailiff',
  SALE_TYPE = 'sale_type',
  DATE = 'date',
  KEYWORD = 'keyword',
  LOT_STATE = 'lot_state',
  OUTBID = 'outbid',
  FAVORITES = 'favorites',
  USER_HISTORY = 'user_history',
  SEGMENT = 'segment',
}

export const ALL_RULE_TYPES: AlertRuleType[] = Object.values(AlertRuleType);

/**
 * Mapping événement métier (déjà câblé en G1.0) → priorité par défaut.
 * On n'utilise QUE les 11 événements existants (aucun nouvel événement créé).
 */
export const EVENT_PRIORITY: Record<string, AlertPriority> = {
  'bid.outbid': AlertPriority.P0, // enchère dépassée
  'payment.created': AlertPriority.P0, // paiement à régler
  'payment.overdue': AlertPriority.P0, // paiement en retard
  'payment.completed': AlertPriority.P0, // confirmation paiement
  'sale.published': AlertPriority.P1, // nouvelle vente correspondant
  'sale.activated': AlertPriority.P1,
  'lot.activated': AlertPriority.P1,
  'user_alert.matched': AlertPriority.P1, // règle d'alerte satisfaite
  'bid.placed': AlertPriority.P2, // activité enchère
  'user.registered': AlertPriority.P3, // onboarding
  'user.email_verified': AlertPriority.P3,
};

/**
 * Événements « ciblés utilisateur » : la cible est un utilisateur précis porté par le
 * payload (pas un fan-out sur des règles). Le reste = événements « catalogue » qui
 * déclenchent l'évaluation des règles d'alerte des utilisateurs.
 */
export const USER_TARGETED_EVENTS = new Set<string>([
  'bid.outbid', // previousBidderUserId
  'payment.created', // winnerUserId
  'payment.overdue', // winnerUserId
  'payment.completed', // winnerUserId
  'user.registered', // userId
  'user.email_verified', // userId
  'user_alert.matched', // userId
]);

/** Événements « catalogue » → évaluation des règles (Phase 4). */
export const CATALOG_EVENTS = new Set<string>([
  'sale.published',
  'sale.activated',
  'lot.activated',
  'bid.placed',
]);

/** Canal recommandé par priorité (recommandation seule ; aucun envoi). */
export function recommendChannel(priority: AlertPriority): AlertChannel {
  switch (priority) {
    case AlertPriority.P0:
      return AlertChannel.PUSH; // le plus immédiat (recommandation)
    default:
      return AlertChannel.EMAIL;
  }
}

/** Statut d'un match calculé (shadow). */
export enum MatchStatus {
  MATCHED = 'MATCHED', // éligible (aurait été notifié si canaux actifs)
  BLOCKED_CONSENT = 'BLOCKED_CONSENT',
  BLOCKED_FREQUENCY = 'BLOCKED_FREQUENCY',
  BLOCKED_PREFERENCES = 'BLOCKED_PREFERENCES',
  SHADOW = 'SHADOW', // calculé mais jamais envoyé (mode global)
}

/** Caps de fréquence par défaut (surchargés par growth_preferences / growth_alert_frequency). */
export const DEFAULT_FREQUENCY_CAPS: Record<FrequencyWindow, number> = {
  [FrequencyWindow.HOUR]: 3,
  [FrequencyWindow.DAY]: 8,
  [FrequencyWindow.WEEK]: 25,
  [FrequencyWindow.MONTH]: 80,
};

/** Décalage de planification (minutes) par priorité — smart scheduler (Phase 7). */
export const SCHEDULE_DELAY_MINUTES: Record<AlertPriority, number> = {
  [AlertPriority.P0]: 0, // immédiat
  [AlertPriority.P1]: 15, // regroupement court
  [AlertPriority.P2]: 120, // batch de 2 h
  [AlertPriority.P3]: 1440, // quotidien
};

/** Heures calmes par défaut (pas d'envoi entre 22h et 8h, heure de Tunis). */
export const QUIET_HOURS = { start: 22, end: 8, tz: 'Africa/Tunis' };
