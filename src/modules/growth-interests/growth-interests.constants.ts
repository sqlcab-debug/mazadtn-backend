/**
 * Interest Graph Engine — constantes (Sprint G1.2A).
 *
 * Source unique de vérité des centres d'intérêt utilisateurs. 100 % ADDITIF, gaté OFF,
 * SHADOW / Monitor-Only, alimenté UNIQUEMENT par les événements G1.0. AUCUN appel externe,
 * AUCUNE IA générative, AUCUNE modification métier. Les valeurs numériques par défaut
 * ci-dessous ne sont que des SEEDS de la table `growth_interest_weights` : le moteur lit
 * toujours les poids depuis la table (rien n'est codé en dur dans le calcul).
 */

/** Flag runtime maître de l'Interest Graph Engine (app_settings). Défaut OFF. */
export const INTERESTS_FLAG = 'growth.interests.enabled';

/** Dimensions d'intérêt (axes du graphe). */
export enum InterestDimension {
  CATEGORY = 'category',
  SUBCATEGORY = 'subcategory',
  CITY = 'city',
  REGION = 'region',
  SELLER = 'seller',
  BAILIFF = 'bailiff',
  BRAND = 'brand',
  MODEL = 'model',
  PRICE_BAND = 'price_band',
  SALE_TYPE = 'sale_type',
  BEHAVIOR = 'behavior', // compteurs comportementaux (bids, wins, payments, alerts…)
}

/** Sources de signal = événements G1.0 (aucun nouvel événement). */
export const SIGNAL_SOURCES = [
  'user.registered',
  'user.email_verified',
  'sale.published',
  'sale.activated',
  'lot.activated',
  'bid.placed',
  'bid.outbid',
  'payment.created',
  'payment.completed',
  'user_alert.matched',
  // Phase 0.5 — signaux d'intention (vues + favoris)
  'lot.viewed',
  'lot.favorited',
  'lot.unfavorited',
] as const;
export type SignalSource = (typeof SIGNAL_SOURCES)[number];

/** Événements porteurs d'un utilisateur (produisent des signaux d'intérêt). */
export const USER_BEARING_EVENTS = new Set<string>([
  'user.registered',
  'user.email_verified',
  'bid.placed',
  'bid.outbid',
  'payment.created',
  'payment.completed',
  'user_alert.matched',
  // Phase 0.5 — signaux d'intention (vues + favoris)
  'lot.viewed',
  'lot.favorited',
  'lot.unfavorited',
]);

/**
 * Poids par défaut par source (SEED de growth_interest_weights). Le moteur lit la table ;
 * ces valeurs ne servent qu'à l'amorçage idempotent (INSERT ... ON CONFLICT DO NOTHING).
 */
export const DEFAULT_SIGNAL_WEIGHTS: { key: string; weight: number; category: string; description: string }[] = [
  { key: 'signal.bid.placed', weight: 5, category: 'signal', description: 'Enchère placée' },
  { key: 'signal.bid.outbid', weight: 3, category: 'signal', description: 'Enchère dépassée (engagement)' },
  { key: 'signal.payment.created', weight: 8, category: 'signal', description: 'Lot adjugé (intention d’achat)' },
  { key: 'signal.payment.completed', weight: 10, category: 'signal', description: 'Paiement confirmé (achat fort)' },
  { key: 'signal.user_alert.matched', weight: 4, category: 'signal', description: 'Alerte déclenchée' },
  { key: 'signal.user.registered', weight: 1, category: 'signal', description: 'Inscription (onboarding/récence)' },
  { key: 'signal.user.email_verified', weight: 1, category: 'signal', description: 'Email vérifié (récence)' },
  // Phase 0.5 — signaux d'intention
  { key: 'signal.lot.viewed', weight: 2, category: 'signal', description: 'Lot consulté (intention faible)' },
  { key: 'signal.lot.favorited', weight: 6, category: 'signal', description: 'Lot mis en favori (intention forte)' },
  { key: 'signal.lot.unfavorited', weight: 1, category: 'signal', description: 'Lot retiré des favoris (désintérêt)' },
  // Paramètres de calcul (également en table, jamais en dur dans le code)
  { key: 'decay.halfLifeDays', weight: 180, category: 'config', description: 'Demi-vie de décroissance (jours)' },
  { key: 'score.saturationK', weight: 50, category: 'config', description: 'Constante de saturation du score 0→100' },
  { key: 'confidence.default', weight: 1, category: 'config', description: 'Confiance par défaut d’un signal' },
];

/** Bandes de budget (dérivées du prix courant / montant). */
export const PRICE_BANDS: { key: string; min: number; max: number | null }[] = [
  { key: '0-1k', min: 0, max: 1000 },
  { key: '1k-5k', min: 1000, max: 5000 },
  { key: '5k-20k', min: 5000, max: 20000 },
  { key: '20k-100k', min: 20000, max: 100000 },
  { key: '100k+', min: 100000, max: null },
];

export function priceBand(price?: number | null): string | null {
  if (price == null || Number.isNaN(Number(price))) return null;
  const p = Number(price);
  const b = PRICE_BANDS.find((x) => p >= x.min && (x.max == null || p < x.max));
  return b?.key ?? null;
}

/** Niveaux d'activité (dérivés des compteurs comportementaux + récence). */
export enum ActivityLevel {
  DORMANT = 'dormant',
  LOW = 'low',
  MEDIUM = 'medium',
  HIGH = 'high',
}

/**
 * Segments SHADOW dérivés du profil (Phase 6). Alimentent growth_user_segments (G0.3).
 * `interest.*` pour ne pas entrer en collision avec les segments existants.
 */
export const INTEREST_SEGMENTS = {
  COLLECTOR: 'interest.collector',
  OCCASIONAL_BUYER: 'interest.occasional_buyer',
  PRO_BUYER: 'interest.pro_buyer',
  VERY_ACTIVE: 'interest.very_active',
  LOW_ACTIVITY: 'interest.low_activity',
  HIGH_BUDGET: 'interest.high_budget',
  LOW_BUDGET: 'interest.low_budget',
  SPECIALIST_AUTO: 'interest.specialist_auto',
  SPECIALIST_REALESTATE: 'interest.specialist_realestate',
  SPECIALIST_INDUSTRY: 'interest.specialist_industry',
  SPECIALIST_IT: 'interest.specialist_it',
} as const;

/** Libellés lisibles (seed growth_segments). */
export const INTEREST_SEGMENT_LABELS: Record<string, string> = {
  [INTEREST_SEGMENTS.COLLECTOR]: 'Collectionneur',
  [INTEREST_SEGMENTS.OCCASIONAL_BUYER]: 'Acheteur occasionnel',
  [INTEREST_SEGMENTS.PRO_BUYER]: 'Acheteur professionnel',
  [INTEREST_SEGMENTS.VERY_ACTIVE]: 'Très actif',
  [INTEREST_SEGMENTS.LOW_ACTIVITY]: 'Faible activité',
  [INTEREST_SEGMENTS.HIGH_BUDGET]: 'Budget élevé',
  [INTEREST_SEGMENTS.LOW_BUDGET]: 'Budget faible',
  [INTEREST_SEGMENTS.SPECIALIST_AUTO]: 'Spécialiste automobile',
  [INTEREST_SEGMENTS.SPECIALIST_REALESTATE]: 'Spécialiste immobilier',
  [INTEREST_SEGMENTS.SPECIALIST_INDUSTRY]: 'Spécialiste industrie',
  [INTEREST_SEGMENTS.SPECIALIST_IT]: 'Spécialiste matériel informatique',
};

/** Un profil non recalculé depuis N jours est considéré OBSOLÈTE. */
export const PROFILE_STALE_DAYS = 30;
