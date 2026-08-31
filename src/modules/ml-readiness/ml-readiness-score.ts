import { DataMinimums, DatasetReadinessInput, MLReadinessResult, ReadinessDimension, ReadinessStatus } from './ml-readiness.types';
import { DEFAULT_DATA_MINIMUMS, assessDatasetReadiness } from './dataset-readiness';

/**
 * ML READINESS SCORE (0..100) DÉTERMINISTE et explicable. NE PAS confondre avec le score
 * d'un modèle : ceci mesure si les DONNÉES permettent d'espérer un ML utile.
 *
 * 9 dimensions pondérées : Data Volume, Label Quality, Feature Coverage, Temporal Coverage,
 * Attribution Quality, Leakage Safety, Class Balance, Business Value, Operational Safety.
 */
export const READINESS_WEIGHTS = {
  dataVolume: 20, labelQuality: 15, featureCoverage: 12, temporalCoverage: 12,
  attributionQuality: 10, leakageSafety: 10, classBalance: 8, businessValue: 5, operationalSafety: 8,
} as const;

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
const ratio = (num: number, den: number) => (den <= 0 ? 0 : Math.min(1, num / den));

export interface ReadinessScoreInputs extends DatasetReadinessInput {
  leakageSafe: boolean;            // aucun leakage détecté sur l'échantillon
  operationalSafe: boolean;        // flags OFF, shadow only, RBAC, no external
  businessValue: number;          // 0..100 (valeur métier du use case ciblé)
}

function statusOf(score: number): ReadinessStatus {
  return score >= 75 ? 'READY' : score >= 45 ? 'PARTIALLY_READY' : 'NOT_READY';
}

export function computeMLReadiness(i: ReadinessScoreInputs, mins: DataMinimums = DEFAULT_DATA_MINIMUMS): MLReadinessResult {
  const maxMissing = Math.max(0, ...Object.values(i.missingnessByFeature || {}));
  const dims: ReadinessDimension[] = [];
  const add = (key: string, score: number, detail: string) => dims.push({ key, score: clamp(score), status: statusOf(clamp(score)), detail });

  add('dataVolume', 100 * ratio(i.sampleCount, mins.minSamples), `${i.sampleCount}/${mins.minSamples} échantillons`);
  const labelScore = 100 * Math.min(ratio(i.positiveLabels, mins.minPositiveLabels), ratio(i.negativeLabels, mins.minNegativeLabels));
  add('labelQuality', labelScore, `+${i.positiveLabels}/-${i.negativeLabels} (min ${mins.minPositiveLabels}/${mins.minNegativeLabels})`);
  add('featureCoverage', i.featureCoveragePct, `couverture features ${i.featureCoveragePct.toFixed(0)}%`);
  add('temporalCoverage', 100 * ratio(i.historyDays, mins.minHistoryDays), `${i.historyDays}j / ${mins.minHistoryDays}j`);
  add('attributionQuality', i.attributionCoveragePct, `attribution ${i.attributionCoveragePct.toFixed(0)}%`);
  add('leakageSafety', i.leakageSafe ? 100 : 0, i.leakageSafe ? 'aucune fuite détectée' : 'FUITE détectée');
  // Équilibre de classes : 100 quand ~50/50, 0 quand tout d'une classe.
  const total = i.positiveLabels + i.negativeLabels;
  const posRate = total > 0 ? i.positiveLabels / total : 0;
  add('classBalance', total > 0 ? 100 * (1 - Math.abs(0.5 - posRate) * 2) : 0, `taux positifs ${(posRate * 100).toFixed(0)}%`);
  add('businessValue', i.businessValue, `valeur métier ${i.businessValue}/100`);
  add('operationalSafety', i.operationalSafe ? 100 : 0, i.operationalSafe ? 'shadow/OFF/RBAC/no-external' : 'garde-fous manquants');

  let sum = 0, wsum = 0;
  for (const [k, w] of Object.entries(READINESS_WEIGHTS)) {
    const d = dims.find((x) => x.key === k); sum += (d?.score ?? 0) * w; wsum += w;
  }
  const score = clamp(sum / wsum);

  const dr = assessDatasetReadiness(i, mins);
  const blockingIssues = [...dr.blockingIssues];
  if (!i.leakageSafe) blockingIssues.push('TEMPORAL_LEAKAGE');
  const warnings = [...dr.warnings];
  if (maxMissing > mins.maxMissingness) warnings.push('IMPUTATION_DOMINATES');

  // Statut global : bloqué s'il existe un blocage dur, sinon dérivé du score.
  const status: ReadinessStatus = blockingIssues.length ? 'NOT_READY' : statusOf(score);

  const recommendedNextSteps: string[] = [];
  if (i.sampleCount < mins.minSamples) recommendedNextSteps.push(`Collecter ${mins.minSamples - i.sampleCount} snapshots labellisés supplémentaires`);
  if (i.positiveLabels < mins.minPositiveLabels) recommendedNextSteps.push(`Obtenir ${mins.minPositiveLabels - i.positiveLabels} labels positifs de plus`);
  if (i.historyDays < mins.minHistoryDays) recommendedNextSteps.push(`Accumuler ${mins.minHistoryDays - i.historyDays}j d'historique de plus`);
  if (i.attributionCoveragePct / 100 < mins.minAttributionCoverage) recommendedNextSteps.push('Améliorer la couverture attribution/consentement');
  if (!recommendedNextSteps.length && status !== 'READY') recommendedNextSteps.push('Poursuivre la collecte et re-mesurer');
  if (status === 'READY') recommendedNextSteps.push('Lancer un backtest temporel et comparer au Rule Engine (SHADOW)');

  return { score, status, dimensions: dims, blockingIssues, warnings, recommendedNextSteps, minimumsUsed: mins };
}
