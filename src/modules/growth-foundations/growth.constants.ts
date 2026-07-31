/**
 * Growth Foundations — constantes partagées (Sprint G0.2).
 *
 * 100 % ADDITIF. Aucun couplage au métier. Tout est désactivable.
 * - Les GATES DE BOOT sont des variables d'ENV (nécessitent un redéploiement) :
 *   elles conditionnent le chargement de Redis/BullMQ AU DÉMARRAGE.
 * - Les FEATURE FLAGS RUNTIME vivent dans `app_settings` (bascule sans redémarrage).
 *
 * Par défaut : TOUT est OFF → aucun changement de comportement métier.
 */

/** Variables d'environnement (gates de boot). */
export const GROWTH_ENV = {
  /** 'true' → enregistre BullMQ + connexion Redis au démarrage. Défaut absent = OFF. */
  WORKERS_ENABLED: 'GROWTH_WORKERS_ENABLED',
  /** 'true' → le relais Outbox (polling) tourne. DB-only, sans Redis. Défaut OFF. */
  OUTBOX_RELAY_ENABLED: 'GROWTH_OUTBOX_RELAY_ENABLED',
  /** Connexion Redis (une des deux formes). */
  REDIS_URL: 'GROWTH_REDIS_URL',
  REDIS_HOST: 'GROWTH_REDIS_HOST',
  REDIS_PORT: 'GROWTH_REDIS_PORT',
  REDIS_PASSWORD: 'GROWTH_REDIS_PASSWORD',
  REDIS_TLS: 'GROWTH_REDIS_TLS',
} as const;

/** Clés de feature flags dans `app_settings` (runtime, défaut OFF). */
export const GROWTH_FLAGS = {
  ENABLED: 'growth.enabled',
  MONITOR_ONLY: 'growth.monitorOnly', // Shadow Mode : produit/enregistre mais aucune action externe
  WORKERS: 'growth.workers.enabled',
  OUTBOX_RELAY: 'growth.outbox.relay.enabled',
  // Capacités (frontières de sortie) — no-op tant que OFF ou monitorOnly
  EMAIL: 'growth.email.enabled',
  NOTIFICATIONS: 'growth.notifications.enabled',
  CRM: 'growth.crm.enabled',
  ANALYTICS: 'growth.analytics.enabled',
  SEO: 'growth.seo.enabled',
  AI: 'growth.ai.enabled',
  // ── Growth Engine Core (Sprint G0.3) — tous OFF par défaut ──
  ENGINE: 'growth.engine.enabled',
  CONSENT: 'growth.consent.enabled',
  SEGMENTATION: 'growth.segmentation.enabled',
  CAMPAIGNS: 'growth.campaigns.enabled',
  TRACKING: 'growth.tracking.enabled',
  PRODUCT_FEED: 'growth.productFeed.enabled',
  DASHBOARD: 'growth.dashboard.enabled',
  // ── Smart Alerts Engine (Sprint G1.1) — OFF par défaut, SHADOW only ──
  ALERTS: 'growth.alerts.enabled',
  // ── Interest Graph Engine (Sprint G1.2A) — OFF par défaut, SHADOW only ──
  INTERESTS: 'growth.interests.enabled',
  // ── Recommendation Core (Sprint G1.2B) — OFF par défaut, SHADOW only ──
  RECOMMENDATIONS: 'growth.recommendations.enabled',
  // ── SEO Intelligence Engine (Sprint G1.4) — OFF par défaut, SHADOW, ne publie rien ──
  SEO_ENGINE: 'growth.seoEngine.enabled',
  // ── Experimentation & Feature Management (Sprint G1.4A) — OFF, aucune expé active ──
  EXPERIMENTS: 'growth.experiments.enabled',
  // ── Placement Engine (Sprint G2.1) — OFF, shadow, aucun affichage réel ──
  PLACEMENTS: 'growth.placements.enabled',
  // ── Recommendation Activation Shadow (Sprint G1.3) — tout OFF (shadowOnly ON = sécurité) ──
  RECO_ACTIVATION: 'growth.recommendations.activation.enabled',
  RECO_ALERTS: 'growth.recommendations.alerts.enabled',
  RECO_HOMEPAGE: 'growth.recommendations.homepage.enabled',
  RECO_SHADOW_ONLY: 'growth.recommendations.shadowOnly',
  RECO_EXPOSURE: 'growth.recommendations.exposure.enabled',
  /** Interrupteur MAÎTRE des appels externes réels. OFF ⇒ ACTIVE interdit, tout en shadow. */
  EXTERNAL_CALLS: 'growth.externalCalls.enabled',
} as const;

/** Nom des queues BullMQ (préfixées pour isolation). */
export const QUEUE_PREFIX = 'mazadtn-growth';
export const QUEUES = {
  GROWTH: 'growth',
  EMAILS: 'emails',
  NOTIFICATIONS: 'notifications',
  CRM: 'crm',
  ANALYTICS: 'analytics',
  SEO: 'seo',
  AI: 'ai',
  PAYMENTS_FOLLOWUP: 'payments-followup',
  ALERTS: 'alerts',
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];
export const ALL_QUEUES: QueueName[] = Object.values(QUEUES);

/** Flag runtime par queue : `growth.queue.<name>.enabled`. */
export function queueFlagKey(name: QueueName): string {
  return `growth.queue.${name}.enabled`;
}

/**
 * Catalogue des types d'événements cibles (voir docs/growth-engine/G0.1B/05).
 * Ne DÉCLENCHE rien en G0.2 (aucun wiring métier) — sert de contrat typé.
 */
export enum GrowthEventType {
  USER_REGISTERED = 'user.registered',
  USER_EMAIL_VERIFIED = 'user.email_verified',
  USER_PHONE_VERIFIED = 'user.phone_verified',
  SELLER_CREATED = 'seller.created',
  SALE_SUBMITTED = 'sale.submitted',
  SALE_ASSIGNED_TO_BAILIFF = 'sale.assigned_to_bailiff',
  SALE_PUBLISHED = 'sale.published',
  SALE_ACTIVATED = 'sale.activated',
  SALE_CLOSED = 'sale.closed',
  LOT_ACTIVATED = 'lot.activated',
  LOT_CLOSED = 'lot.closed',
  BID_PLACED = 'bid.placed',
  BID_OUTBID = 'bid.outbid',
  SALE_REGISTRATION_CREATED = 'sale_registration.created',
  CAUTION_PAID = 'caution.paid',
  PAYMENT_CREATED = 'payment.created',
  PAYMENT_OVERDUE = 'payment.overdue',
  PAYMENT_COMPLETED = 'payment.completed',
  USER_ALERT_MATCHED = 'user_alert.matched',
  SELLER_REVIEW_CREATED = 'seller_review.created',
  SUPPORT_TICKET_CREATED = 'support_ticket.created',
  CRM_PROFILE_CREATED = 'crm_profile.created',
  // Événement technique interne (self-test du pipeline, sans effet métier)
  GROWTH_TEST_PING = 'growth.test_ping',
}

/** Mapping événement → queue de destination par défaut. */
export const EVENT_QUEUE_ROUTING: Partial<Record<GrowthEventType, QueueName>> = {
  [GrowthEventType.USER_REGISTERED]: QUEUES.CRM,
  [GrowthEventType.USER_EMAIL_VERIFIED]: QUEUES.ANALYTICS,
  [GrowthEventType.SALE_PUBLISHED]: QUEUES.NOTIFICATIONS,
  [GrowthEventType.SALE_ACTIVATED]: QUEUES.NOTIFICATIONS,
  [GrowthEventType.LOT_ACTIVATED]: QUEUES.ALERTS,
  [GrowthEventType.BID_PLACED]: QUEUES.ANALYTICS,
  [GrowthEventType.BID_OUTBID]: QUEUES.NOTIFICATIONS,
  [GrowthEventType.PAYMENT_CREATED]: QUEUES.EMAILS,
  [GrowthEventType.PAYMENT_OVERDUE]: QUEUES.PAYMENTS_FOLLOWUP,
  [GrowthEventType.PAYMENT_COMPLETED]: QUEUES.CRM,
  [GrowthEventType.USER_ALERT_MATCHED]: QUEUES.ALERTS,
  [GrowthEventType.GROWTH_TEST_PING]: QUEUES.GROWTH,
};

/** Statuts d'une ligne d'outbox. */
export enum OutboxStatus {
  PENDING = 'PENDING',
  PROCESSING = 'PROCESSING',
  PROCESSED = 'PROCESSED',
  FAILED = 'FAILED',
  DEAD = 'DEAD',
}

/** Politique de retry par défaut (outbox + BullMQ). */
export const RETRY_POLICY = {
  MAX_ATTEMPTS: 5,
  BACKOFF_BASE_MS: 2000, // 2s, 4s, 8s, 16s, 32s (exponentiel)
  BACKOFF_TYPE: 'exponential' as const,
};
