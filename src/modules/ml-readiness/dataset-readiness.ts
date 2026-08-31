import { DataMinimums, DatasetReadinessInput, ReadinessStatus } from './ml-readiness.types';

/**
 * Seuils de ML readiness (DATA_MINIMUMS). JUSTIFIÉS (ADR-023), NON choisis pour forcer PASS.
 *
 *  - minSamples 500 / minPositive 100 / minNegative 100 : plancher usuel pour une
 *    régression logistique à ~10 features sans surapprentissage (≈ 10 événements/feature).
 *  - minHistoryDays 180 : au moins deux trimestres pour un split temporel non trivial et
 *    capter une saisonnalité minimale des ventes.
 *  - maxMissingness 0.30 : au-delà, l'imputation domine le signal.
 *  - minAttributionCoverage 0.40 : sous 40 %, les features de canal/tracking sont non fiables.
 */
export const DEFAULT_DATA_MINIMUMS: DataMinimums = {
  minSamples: 500,
  minPositiveLabels: 100,
  minNegativeLabels: 100,
  minHistoryDays: 180,
  maxMissingness: 0.30,
  minAttributionCoverage: 0.40,
};

function avg(vals: number[]): number { return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0; }

export interface DatasetReadinessAssessment {
  status: ReadinessStatus;
  reasons: string[];
  blockingIssues: string[];
  warnings: string[];
  maxMissingness: number;
  minimums: DataMinimums;
}

/** Audit reproductible du dataset → READY / PARTIALLY_READY / NOT_READY + reasons[]. */
export function assessDatasetReadiness(input: DatasetReadinessInput, mins: DataMinimums = DEFAULT_DATA_MINIMUMS): DatasetReadinessAssessment {
  const blockingIssues: string[] = [];
  const warnings: string[] = [];
  const reasons: string[] = [];
  const maxMissingness = Math.max(0, ...Object.values(input.missingnessByFeature || {}));

  if (input.sampleCount < mins.minSamples) blockingIssues.push(`INSUFFICIENT_SAMPLES (${input.sampleCount} < ${mins.minSamples})`);
  if (input.positiveLabels < mins.minPositiveLabels) blockingIssues.push(`INSUFFICIENT_POSITIVE_LABELS (${input.positiveLabels} < ${mins.minPositiveLabels})`);
  if (input.negativeLabels < mins.minNegativeLabels) blockingIssues.push(`INSUFFICIENT_NEGATIVE_LABELS (${input.negativeLabels} < ${mins.minNegativeLabels})`);
  if (input.historyDays < mins.minHistoryDays) blockingIssues.push(`INSUFFICIENT_HISTORY (${input.historyDays}j < ${mins.minHistoryDays}j)`);
  if (maxMissingness > mins.maxMissingness) blockingIssues.push(`FEATURE_MISSINGNESS_HIGH (${(maxMissingness * 100).toFixed(0)}% > ${(mins.maxMissingness * 100).toFixed(0)}%)`);
  if (input.attributionCoveragePct / 100 < mins.minAttributionCoverage) warnings.push(`ATTRIBUTION_COVERAGE_LOW (${input.attributionCoveragePct.toFixed(0)}% < ${(mins.minAttributionCoverage * 100).toFixed(0)}%)`);
  if (input.featureCoveragePct < 60) warnings.push(`FEATURE_COVERAGE_LOW (${input.featureCoveragePct.toFixed(0)}%)`);
  if (input.labelCoveragePct < 60) warnings.push(`LABEL_COVERAGE_LOW (${input.labelCoveragePct.toFixed(0)}%)`);
  if (!input.freshnessOk) warnings.push('DATA_FRESHNESS_DEGRADED');
  if (!input.schemaConsistent) blockingIssues.push('SCHEMA_INCONSISTENT');

  let status: ReadinessStatus;
  if (blockingIssues.length > 0) status = 'NOT_READY';
  else if (warnings.length > 0) status = 'PARTIALLY_READY';
  else status = 'READY';

  reasons.push(`samples=${input.sampleCount}, +labels=${input.positiveLabels}, -labels=${input.negativeLabels}, history=${input.historyDays}j, maxMissing=${(maxMissingness * 100).toFixed(0)}%, attr=${input.attributionCoveragePct.toFixed(0)}%`);
  return { status, reasons, blockingIssues, warnings, maxMissingness, minimums: mins };
}

export { avg };
