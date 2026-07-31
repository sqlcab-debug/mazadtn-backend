/**
 * Recommendation Core — constantes (Sprint G1.2B).
 *
 * SEULE source officielle des recommandations. 100 % ADDITIF, gaté OFF, SHADOW,
 * asynchrone, reproductible, EXPLICABLE, auditable. AUCUNE IA générative, AUCUN
 * apprentissage opaque, AUCUN appel externe, AUCUN impact métier. Consomme l'Interest
 * Graph (G1.2A), les segments (G0.3) et le catalogue (lecture seule). Les valeurs par
 * défaut ci-dessous ne sont que des SEEDS de `growth_recommendation_weights` : le moteur
 * lit toujours les poids depuis la table (rien de codé en dur).
 */

/** Flag runtime maître du Recommendation Core (app_settings). Défaut OFF. */
export const RECOMMENDATIONS_FLAG = 'growth.recommendations.enabled';

/** Composants de score (Phase 3). Chaque composant = points MAX (poids) × valeur ∈ [0,1]. */
export enum ScoreComponent {
  CATEGORY = 'category',       // intérêt catégorie (Interest Graph)
  SELLER = 'seller',           // intérêt vendeur
  REGION = 'region',           // intérêt région
  PRICE = 'price',             // intérêt fourchette de prix
  RECENCY = 'recency',         // fraîcheur du lot
  POPULARITY = 'popularity',   // popularité (enchères + vues)
  ACTIVITY = 'activity',       // activité de l'utilisateur
  SALE_FRESHNESS = 'sale_freshness', // fraîcheur de la vente
  AVAILABILITY = 'availability',     // disponibilité du lot
  SEGMENT = 'segment',         // adéquation segment utilisateur
}

/** Libellés lisibles pour l'explication (Phase 4). */
export const COMPONENT_LABELS: Record<ScoreComponent, string> = {
  [ScoreComponent.CATEGORY]: 'Catégorie préférée',
  [ScoreComponent.SELLER]: 'Même vendeur',
  [ScoreComponent.REGION]: 'Région habituelle',
  [ScoreComponent.PRICE]: 'Budget compatible',
  [ScoreComponent.RECENCY]: 'Lot récent',
  [ScoreComponent.POPULARITY]: 'Lot populaire',
  [ScoreComponent.ACTIVITY]: 'Profil actif',
  [ScoreComponent.SALE_FRESHNESS]: 'Vente récente',
  [ScoreComponent.AVAILABILITY]: 'Disponible maintenant',
  [ScoreComponent.SEGMENT]: 'Segment utilisateur',
};

/**
 * Poids par défaut = points MAX par composant (SEED de growth_recommendation_weights).
 * Somme ≈ 100 → score naturellement borné 0→100 (capé). Configurables en base.
 */
export const DEFAULT_RECO_WEIGHTS: { key: string; weight: number; category: string; description: string }[] = [
  { key: 'weight.category', weight: 30, category: 'weight', description: 'Points max — intérêt catégorie' },
  { key: 'weight.price', weight: 15, category: 'weight', description: 'Points max — budget compatible' },
  { key: 'weight.seller', weight: 12, category: 'weight', description: 'Points max — même vendeur' },
  { key: 'weight.segment', weight: 12, category: 'weight', description: 'Points max — segment utilisateur' },
  { key: 'weight.popularity', weight: 10, category: 'weight', description: 'Points max — popularité' },
  { key: 'weight.region', weight: 8, category: 'weight', description: 'Points max — région' },
  { key: 'weight.recency', weight: 7, category: 'weight', description: 'Points max — fraîcheur du lot' },
  { key: 'weight.activity', weight: 3, category: 'weight', description: 'Points max — activité utilisateur' },
  { key: 'weight.sale_freshness', weight: 2, category: 'weight', description: 'Points max — fraîcheur de la vente' },
  { key: 'weight.availability', weight: 1, category: 'weight', description: 'Points max — disponibilité' },
  // Paramètres de normalisation (également en table, jamais en dur)
  { key: 'param.recency.tauDays', weight: 21, category: 'param', description: 'Constante de fraîcheur lot (jours)' },
  { key: 'param.saleFreshness.tauDays', weight: 30, category: 'param', description: 'Constante de fraîcheur vente (jours)' },
  { key: 'param.popularity.norm', weight: 50, category: 'param', description: 'Normalisation popularité (bids×2 + vues/10)' },
  { key: 'param.cache.ttlSeconds', weight: 900, category: 'param', description: 'TTL du cache de recommandations (s)' },
  { key: 'param.candidates.max', weight: 300, category: 'param', description: 'Nombre max de lots candidats évalués' },
  { key: 'param.results.max', weight: 20, category: 'param', description: 'Nombre max de recommandations retournées' },
];

/** Valeur d'activité par niveau (profil Interest Graph). */
export const ACTIVITY_VALUE: Record<string, number> = {
  high: 1, medium: 0.6, low: 0.3, dormant: 0.1,
};

/** Correspondance segment spécialiste → familles de mots-clés catégorie. */
export const SPECIALIST_KEYWORDS: Record<string, RegExp> = {
  'interest.specialist_auto': /(auto|voiture|véhicule|vehicule|moto|camion)/i,
  'interest.specialist_realestate': /(immobil|terrain|appartement|villa|maison|foncier)/i,
  'interest.specialist_industry': /(industr|machine|équipement|equipement|usine)/i,
  'interest.specialist_it': /(informatique|ordinateur|serveur|électronique|electronique)/i,
};

/** Portées de recommandation. */
export enum RecoScope {
  LOTS = 'lots',
  SALES = 'sales',
}
