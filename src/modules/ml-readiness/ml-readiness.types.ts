/**
 * Phase 4 — Optimization / ML Readiness. TYPES.
 *
 * Objectif du gate : déterminer FACTUELLEMENT si les données permettent du ML utile,
 * comparer tout modèle candidat au Rule Engine (baseline officielle, GATE 5), et rester
 * en SHADOW. Aucune action métier, aucune dépense, aucun appel externe.
 *
 * DISTINCTION CLÉ (ADR-023) :
 *  - ENGINEERING readiness  = le pipeline (audit/registry/snapshots/backtest) fonctionne.
 *  - PRODUCTION DATA readiness = les VRAIES données MazadTN suffisent au ML.
 * Un pipeline vert sur fixture ne prouve JAMAIS que les données de prod sont ML_READY.
 */

export type ReadinessStatus = 'READY' | 'PARTIALLY_READY' | 'NOT_READY';
export type FeatureType = 'numeric' | 'boolean' | 'categorical';
export type LeakageRisk = 'NONE' | 'POSSIBLE' | 'FUTURE';

/** Définition versionnée d'une feature (FeatureRegistry). */
export interface FeatureDefinition {
  name: string;
  version: number;
  source: string;            // table/domaine d'origine
  type: FeatureType;
  /** Estimation de disponibilité (% de lignes où la feature existe). */
  availabilityPct: number | null;
  missingPct: number | null;
  freshness: 'REALTIME' | 'LT_1H' | 'LT_24H' | 'BATCH' | 'UNKNOWN';
  historicalDepthDays: number | null;
  piiRisk: boolean;
  leakageRisk: LeakageRisk;  // FUTURE = interdite comme feature de prédiction antérieure
  usable: boolean;
  reason: string;
}

/** Un ensemble de features versionné (reproductibilité). */
export interface FeatureSet {
  version: string;           // ex. PROMOTION_PRIORITY_FEATURES_V1
  featureNames: string[];    // ordre stable = ordre du vecteur
}

/** Définition de label calculable (jamais une valeur future utilisée comme feature). */
export interface LabelDefinition {
  name: string;
  description: string;
  /** Fenêtre d'observation après l'instant de décision (ms) requise pour connaître le label. */
  observationWindowMs: number;
  computable: boolean;
  reason: string;
}

/** Ligne de dataset temporel : features connues à decisionInstant, label = futur autorisé. */
export interface TemporalSnapshotRow {
  entityId: string;                 // lotId (jamais de PII)
  decisionInstantMs: number;        // instant de décision (J-7/J-3/J-1/H-3…)
  auctionStartMs: number | null;
  auctionEndMs: number | null;
  category?: string | null;
  sellerType?: string | null;
  features: Record<string, number | boolean | null>;
  /** timestamp (ms) de dernière mise à jour connue de chaque feature (anti-leakage). */
  featureAsOfMs?: Record<string, number>;
  label: 0 | 1 | null;              // null = non observable (fenêtre non écoulée)
  labelName: string;
}

export interface DatasetRow {
  entityId: string;
  decisionInstantMs: number;
  x: number[];                      // vecteur de features (ordre = featureSet.featureNames)
  y: 0 | 1;
  category?: string | null;
}

export interface Dataset {
  featureVersion: string;
  featureNames: string[];
  labelName: string;
  rows: DatasetRow[];
  rowCount: number;
  positives: number;
  negatives: number;
  dateRangeMs: { min: number; max: number } | null;
  fingerprint: string;              // sha256 déterministe
}

/** Seuils de ML readiness (DATA_MINIMUMS) — configurables & JUSTIFIÉS (ADR-023). */
export interface DataMinimums {
  minSamples: number;
  minPositiveLabels: number;
  minNegativeLabels: number;
  minHistoryDays: number;
  maxMissingness: number;           // 0..1
  minAttributionCoverage: number;   // 0..1
}

export interface DatasetReadinessInput {
  sampleCount: number;
  positiveLabels: number;
  negativeLabels: number;
  historyDays: number;
  missingnessByFeature: Record<string, number>; // 0..1
  attributionCoveragePct: number;               // 0..100
  featureCoveragePct: number;                   // 0..100 (features usables présentes)
  labelCoveragePct: number;                     // 0..100 (lignes avec label observable)
  freshnessOk: boolean;
  schemaConsistent: boolean;
}

export interface ReadinessDimension {
  key: string;
  score: number;                    // 0..100
  status: ReadinessStatus;
  detail: string;
}

export interface MLReadinessResult {
  score: number;                    // 0..100 (agrégé, déterministe)
  status: ReadinessStatus;
  dimensions: ReadinessDimension[];
  blockingIssues: string[];
  warnings: string[];
  recommendedNextSteps: string[];
  minimumsUsed: DataMinimums;
  computedAtIso?: string;
}

export type UseCaseKey =
  | 'PROMOTION_PRIORITY' | 'BIDDER_PROBABILITY' | 'CHANNEL_OPTIMIZATION'
  | 'BUDGET_OPTIMIZATION' | 'AUCTION_OUTCOME';

export interface UseCaseAssessment {
  key: UseCaseKey;
  title: string;
  businessValue: 'LOW' | 'MEDIUM' | 'HIGH';
  labelAvailable: boolean;
  featureAvailable: boolean;
  sampleAdequate: boolean;
  risk: 'LOW' | 'MEDIUM' | 'HIGH';
  explainability: 'LOW' | 'MEDIUM' | 'HIGH';
  dataReadiness: ReadinessStatus;
  recommendedNow: boolean;
  reasons: string[];
}

/** Résultat de métriques de classification (baseline ou modèle). */
export interface ClassificationMetrics {
  n: number;
  positives: number;
  threshold: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
  rocAuc: number | null;
  prAuc: number | null;
  precisionAtK: number | null;
  k: number;
  brier: number | null;             // calibration (plus bas = mieux)
}

export type BacktestVerdict = 'KEEP_RULE_ENGINE' | 'ML_SHADOW_CANDIDATE' | 'INSUFFICIENT_DATA';

export interface BacktestResult {
  status: 'OK' | 'NOT_RUN' | 'INSUFFICIENT_DATA';
  labelName: string;
  featureVersion: string;
  datasetFingerprint: string | null;
  split: { train: number; validation: number; test: number } | null;
  rule: ClassificationMetrics | null;
  model: ClassificationMetrics | null;
  improvement: { metric: string; delta: number | null; thresholdToWin: number } | null;
  verdict: BacktestVerdict;
  reasons: string[];
  leakageChecks: { passed: boolean; details: string[] };
}
