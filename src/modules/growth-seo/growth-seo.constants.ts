/**
 * SEO Intelligence Engine — constantes (Sprint G1.4).
 *
 * SOURCE OFFICIELLE (future) de toutes les données SEO. 100 % ADDITIF, gaté OFF, SHADOW.
 * NE PUBLIE RIEN tant que le flag est OFF. AUCUN appel externe, AUCUNE IA, AUCUNE modif
 * métier. NE TOUCHE PAS au sitemap live (`modules/sitemap`) ni au prerender existants.
 * Consomme l'Interest Graph (G1.2A), le Recommendation Core (G1.2B) et le catalogue
 * (lecture seule). Les poids par défaut sont des SEEDS de `growth_seo_weights` (configurables).
 */

/** Flag runtime maître du SEO Engine (distinct de la capacité `growth.seo.enabled`). */
export const SEO_ENGINE_FLAG = 'growth.seoEngine.enabled';

/** Base URL publique (les pages shadow ne sont PAS servies ; l'URL sert au canonical calculé). */
export const SEO_SITE = 'https://mazadtn.com';

/** Locales supportées (hreflang). */
export const SEO_LOCALES = ['fr', 'ar', 'en'] as const;
export type SeoLocale = (typeof SEO_LOCALES)[number];

/** Limites de méta (bonnes pratiques). */
export const META_LIMITS = { titleMax: 60, descMin: 70, descMax: 160 };

/** Types de landing pages (Phase 4). */
export enum SeoPageType {
  CATEGORY = 'category',
  CITY = 'city',
  SELLER = 'seller',
  BAILIFF = 'bailiff',
  BRAND = 'brand',
  SALE_TYPE = 'sale_type',
  CATEGORY_CITY = 'category_city',
  CATEGORY_BRAND = 'category_brand',
  CATEGORY_BUDGET = 'category_budget',
  CITY_SALE = 'city_sale',
  TRENDING = 'trending',
  POPULAR = 'popular',
}

/** Statut d'une page shadow. */
export enum SeoPageStatus {
  DRAFT = 'draft',           // préparée, non validée
  READY = 'ready',           // complète + qualité OK → publiable (mais NON publiée en G1.4)
  INCOMPLETE = 'incomplete', // manque des éléments (voir quality)
}

/** Codes de problèmes qualité (Phase 8). */
export enum SeoQualityIssue {
  EMPTY = 'empty_page',
  DUPLICATE = 'duplicate',
  MISSING_CANONICAL = 'missing_canonical',
  MISSING_META = 'missing_meta',
  DESC_SHORT = 'description_short',
  DESC_LONG = 'description_long',
  INVALID_JSON = 'invalid_jsonld',
  ORPHAN = 'orphan_page',
  NOT_FOUND = 'not_found_404',
  REDIRECT_LOOP = 'redirect_loop',
}

/**
 * Poids par défaut du SEO Score (SEED de growth_seo_weights). Somme ≈ 100 → score borné.
 * Le moteur lit la table (configurable) ; ces valeurs ne servent qu'à l'amorçage.
 */
export const DEFAULT_SEO_WEIGHTS: { key: string; weight: number; category: string; description: string }[] = [
  { key: 'weight.popularity', weight: 22, category: 'weight', description: 'Popularité (enchères + vues)' },
  { key: 'weight.interest', weight: 18, category: 'weight', description: 'Intérêt (Interest Graph)' },
  { key: 'weight.volume', weight: 15, category: 'weight', description: 'Volume de lots actifs' },
  { key: 'weight.visits', weight: 12, category: 'weight', description: 'Nombre de visites (vues)' },
  { key: 'weight.bids', weight: 12, category: 'weight', description: 'Nombre d’enchères' },
  { key: 'weight.freshness', weight: 10, category: 'weight', description: 'Fraîcheur (récence)' },
  { key: 'weight.performance', weight: 6, category: 'weight', description: 'Performance (conversion/paiements)' },
  { key: 'weight.completeness', weight: 5, category: 'weight', description: 'Complétude SEO (meta/jsonld)' },
  // Paramètres de normalisation
  { key: 'param.popularity.norm', weight: 200, category: 'param', description: 'Normalisation popularité' },
  { key: 'param.volume.norm', weight: 50, category: 'param', description: 'Normalisation volume' },
  { key: 'param.interest.norm', weight: 100, category: 'param', description: 'Normalisation intérêt' },
  { key: 'param.freshness.tauDays', weight: 30, category: 'param', description: 'Constante de fraîcheur (jours)' },
];

/** Slugify (ASCII, minuscule, tirets) — déterministe. */
export function slugify(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // retire les diacritiques combinants
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .trim();
}

/** Bandes de budget (réutilise la logique catalogue). */
export const SEO_BUDGET_BANDS = ['0-1k', '1k-5k', '5k-20k', '20k-100k', '100k+'];
