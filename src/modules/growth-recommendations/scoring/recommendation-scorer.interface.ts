import { ScoreComponent } from '../growth-recommendations.constants';

/**
 * Contrat d'un moteur de scoring de recommandation.
 *
 * EXTENSIBILITÉ (exigence Enterprise) : un futur scorer IA/ML implémentera cette MÊME
 * interface et remplacera l'implémentation par défaut (`HeuristicScorer`) via le token
 * `RECOMMENDATION_SCORER` — SANS casser l'API ni les consommateurs. Le contrat impose de
 * retourner un score 0→100 ET une explication (même un modèle ML devra fournir une
 * justification, pour préserver l'explicabilité).
 */
export const RECOMMENDATION_SCORER = 'RECOMMENDATION_SCORER';

/** Lot candidat (contexte métier, lecture seule). */
export interface LotCandidate {
  lotId: string;
  saleId: string | null;
  categoryId: string | null;
  categoryName: string | null;
  sellerId: string | null;
  region: string | null;
  city: string | null;
  price: number | null;
  status: string | null;
  bidCount: number;
  viewCount: number;
  lotCreatedAtMs: number | null;
  saleStartsAtMs: number | null;
  endsAtMs: number | null;
}

/** Contexte d'intérêt de l'utilisateur (préchargé depuis l'Interest Graph). */
export interface UserContext {
  userId: string;
  categoryScores: Record<string, number>; // key → score 0..100
  sellerScores: Record<string, number>;
  regionScores: Record<string, number>;
  priceScores: Record<string, number>; // par bande
  activityLevel: string;
  segments: string[];
}

/** Un poste d'explication (Phase 4). */
export interface ExplanationItem {
  component: ScoreComponent;
  label: string;
  points: number;
  detail?: string;
}

/** Résultat scoré + explicable. */
export interface ScoredRecommendation {
  lotId: string;
  saleId: string | null;
  score: number; // 0..100
  explanation: ExplanationItem[];
}

/** Paramètres de normalisation (issus des poids configurables). */
export interface ScorerParams {
  weights: Record<string, number>; // weight.<component> → points max
  recencyTauDays: number;
  saleFreshnessTauDays: number;
  popularityNorm: number;
  nowMs: number;
}

export interface RecommendationScorer {
  /** Nom de la stratégie (observabilité). */
  readonly name: string;
  /** Score déterministe + explication d'un lot pour un utilisateur. PUR (aucune I/O). */
  score(lot: LotCandidate, ctx: UserContext, params: ScorerParams): ScoredRecommendation;
}
