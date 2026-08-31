/**
 * Abstraction de modèle de décision. Le backend production NE dépend JAMAIS d'un notebook :
 * toute inférence future passe par cette interface explicite. Un modèle NE décide rien —
 * il produit une probabilité SHADOW comparée au Rule Engine (baseline officielle).
 */
export interface ModelMetadata {
  modelName: string;
  modelVersion: string;
  featureVersion: string;
  trainedAtIso: string | null;
  datasetFingerprint: string | null;
  trainingConfig?: Record<string, unknown>;
}

export interface DecisionModel {
  /** Probabilité (0..1) pour un vecteur de features (ordre = featureVersion). */
  predict(x: number[]): number;
  predictBatch(xs: number[][]): number[];
  getVersion(): string;
  getMetadata(): ModelMetadata;
}
