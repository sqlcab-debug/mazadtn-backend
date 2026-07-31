/**
 * Placement Engine — constantes (Sprint G2.1).
 *
 * SEULE couche autorisée à décider OÙ / QUOI / COMBIEN afficher. Le moteur ne connaît pas
 * React : le frontend demande « que dois-je afficher ici ? ». 100 % ADDITIF, gaté OFF,
 * SHADOW par défaut. Intègre FeatureDecision (G1.4A) + Recommendation Core (G1.2B) + Interest
 * Graph (via reco). AUCUN appel externe, AUCUNE modif métier. Aucun changement visible tant
 * que le rollout (feature flag) est OFF.
 */

/** Flag runtime maître du Placement Engine (app_settings). Défaut OFF. */
export const PLACEMENTS_FLAG = 'growth.placements.enabled';

/** Emplacements gérés (Phase 3). */
export const PLACEMENT_KEYS = [
  'homepage.hero',
  'homepage.recommended',
  'homepage.trending',
  'homepage.recent',
  'homepage.popular',
  'sale.related',
  'lot.related',
  'search.recommended',
  'category.recommended',
  'seller.recommended',
] as const;
export type PlacementKey = (typeof PLACEMENT_KEYS)[number];

/** Type de contenu d'un placement. */
export enum ContentType {
  LOTS = 'lots',
  SALES = 'sales',
  MIXED = 'mixed',
}

/** Stratégie de fallback (Phase 4). */
export enum FallbackStrategy {
  RECO_ANONYMOUS = 'reco_anonymous', // reco froide (popularité/récence/dispo)
  POPULAR_SALES = 'popular_sales',
  RECENT_SALES = 'recent_sales',
  ENDING_SOON = 'ending_soon',
  CATALOG = 'catalog',               // lots actifs récents
  NONE = 'none',
}

/** Décision d'un placement (shadow). */
export enum PlacementDecision {
  DISABLED = 'disabled',   // feature OFF / plateforme OFF → rien
  SHOWN = 'shown',         // recommandations réelles
  FALLBACK = 'fallback',   // repli catalogue/populaire
}

/** Dimensions de variation (BONUS Enterprise, sans toucher au frontend). */
export const PLACEMENT_DIMENSIONS = ['segment', 'language', 'device', 'campaign', 'experiment', 'season'] as const;
export type PlacementDimension = (typeof PLACEMENT_DIMENSIONS)[number];

/**
 * Définitions par défaut des placements (SEED de growth_placements). Chaque placement :
 * scope, type de contenu, taille, priorité, feature_key (contrôlé par FeatureDecision),
 * stratégie de fallback.
 */
export const DEFAULT_PLACEMENTS: Array<{
  key: PlacementKey; name: string; scope: string; content_type: ContentType;
  size: number; priority: number; feature_key: string; fallback: FallbackStrategy;
}> = [
  { key: 'homepage.hero',         name: 'Accueil — Hero',            scope: 'homepage', content_type: ContentType.SALES, size: 3,  priority: 1,  feature_key: 'homepage_hero',         fallback: FallbackStrategy.POPULAR_SALES },
  { key: 'homepage.recommended',  name: 'Accueil — Recommandé',      scope: 'homepage', content_type: ContentType.LOTS,  size: 12, priority: 2,  feature_key: 'homepage_recommended', fallback: FallbackStrategy.RECO_ANONYMOUS },
  { key: 'homepage.trending',     name: 'Accueil — Tendances',       scope: 'homepage', content_type: ContentType.LOTS,  size: 8,  priority: 3,  feature_key: 'homepage_trending',    fallback: FallbackStrategy.CATALOG },
  { key: 'homepage.recent',       name: 'Accueil — Récents',         scope: 'homepage', content_type: ContentType.SALES, size: 8,  priority: 4,  feature_key: 'homepage_recent',      fallback: FallbackStrategy.RECENT_SALES },
  { key: 'homepage.popular',      name: 'Accueil — Populaires',      scope: 'homepage', content_type: ContentType.LOTS,  size: 8,  priority: 5,  feature_key: 'homepage_popular',     fallback: FallbackStrategy.CATALOG },
  { key: 'sale.related',          name: 'Vente — Similaires',        scope: 'sale',     content_type: ContentType.LOTS,  size: 8,  priority: 6,  feature_key: 'sale_related',         fallback: FallbackStrategy.CATALOG },
  { key: 'lot.related',           name: 'Lot — Similaires',          scope: 'lot',      content_type: ContentType.LOTS,  size: 8,  priority: 7,  feature_key: 'lot_related',          fallback: FallbackStrategy.CATALOG },
  { key: 'search.recommended',    name: 'Recherche — Recommandé',    scope: 'search',   content_type: ContentType.LOTS,  size: 8,  priority: 8,  feature_key: 'search_recommended',   fallback: FallbackStrategy.RECO_ANONYMOUS },
  { key: 'category.recommended',  name: 'Catégorie — Recommandé',    scope: 'category', content_type: ContentType.LOTS,  size: 8,  priority: 9,  feature_key: 'category_recommended', fallback: FallbackStrategy.CATALOG },
  { key: 'seller.recommended',    name: 'Vendeur — Recommandé',      scope: 'seller',   content_type: ContentType.LOTS,  size: 8,  priority: 10, feature_key: 'seller_recommended',   fallback: FallbackStrategy.CATALOG },
];

export const HOMEPAGE_PLACEMENTS: PlacementKey[] = DEFAULT_PLACEMENTS.filter((p) => p.scope === 'homepage').map((p) => p.key);
