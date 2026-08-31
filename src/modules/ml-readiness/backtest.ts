import { BacktestResult, TemporalSnapshotRow } from './ml-readiness.types';
import { buildDataset } from './dataset-builder';
import { temporalSplit, splitIsTemporallyOrdered } from './temporal-split';
import { validateDatasetLeakage } from './leakage-guard';
import { evaluateMetrics, pickThreshold, Scored } from './metrics';
import { LogisticModel } from './model/logistic-model';
import { RuleBasedDecisionModel } from './model/rule-based-decision-model';

/**
 * Backtest TEMPOREL offline : compare le Rule Engine (baseline) à un modèle logistique
 * candidat sur un TEST SET jamais vu, sans aucune fuite. Le ML peut PERDRE — c'est un
 * résultat valide (KEEP_RULE_ENGINE). Aucune activation production, aucune dépense.
 *
 * Seuil d'amélioration défini AVANT l'entraînement (pas de cherry-picking).
 */
export interface BacktestConfig {
  minTrain: number;
  minTest: number;
  minTestPositives: number;
  primaryMetric: 'precisionAtK' | 'prAuc' | 'rocAuc' | 'f1';
  improvementThreshold: number; // gain minimal sur la métrique primaire pour battre la baseline
  k: number;
  trainedAtIso?: string;        // horodatage fourni par l'appelant (déterminisme)
}
export const DEFAULT_BACKTEST_CONFIG: BacktestConfig = {
  minTrain: 200, minTest: 80, minTestPositives: 15,
  primaryMetric: 'precisionAtK', improvementThreshold: 0.05, k: 10,
};

export function runBacktest(snapshots: TemporalSnapshotRow[], featureVersion: string, labelName: string, cfg: Partial<BacktestConfig> = {}): BacktestResult {
  const c: BacktestConfig = { ...DEFAULT_BACKTEST_CONFIG, ...cfg };
  const leak = validateDatasetLeakage(snapshots);
  const leakageChecks = { passed: leak.passed, details: leak.details };
  if (!leak.passed) {
    return { status: 'NOT_RUN', labelName, featureVersion, datasetFingerprint: null, split: null, rule: null, model: null, improvement: null, verdict: 'INSUFFICIENT_DATA', reasons: ['LEAKAGE_DETECTED — dataset rejeté'], leakageChecks };
  }

  const ds = buildDataset(snapshots, { featureVersion, labelName });
  const split = temporalSplit(ds.rows);
  const ordered = splitIsTemporallyOrdered(split);
  const reasons: string[] = [];
  if (!ordered) reasons.push('SPLIT_NOT_TEMPORAL — ordre train<val<test non respecté ou entity leakage');

  const nTrain = split.train.length, nTest = split.test.length;
  const testPos = split.test.filter((r) => r.y === 1).length;
  if (nTrain < c.minTrain || nTest < c.minTest || testPos < c.minTestPositives || !ordered) {
    if (nTrain < c.minTrain) reasons.push(`INSUFFICIENT_TRAIN (${nTrain} < ${c.minTrain})`);
    if (nTest < c.minTest) reasons.push(`INSUFFICIENT_TEST (${nTest} < ${c.minTest})`);
    if (testPos < c.minTestPositives) reasons.push(`INSUFFICIENT_TEST_POSITIVES (${testPos} < ${c.minTestPositives})`);
    return { status: 'INSUFFICIENT_DATA', labelName, featureVersion, datasetFingerprint: ds.fingerprint, split: { train: nTrain, validation: split.validation.length, test: nTest }, rule: null, model: null, improvement: null, verdict: 'INSUFFICIENT_DATA', reasons, leakageChecks };
  }

  // Baseline Rule Engine (aucun entraînement).
  const ruleModel = new RuleBasedDecisionModel(ds.featureNames, labelName);
  const ruleScoredTest: Scored[] = split.test.map((r) => ({ score: ruleModel.predict(r.x), label: r.y }));

  // Modèle candidat : entraîné sur TRAIN, seuil choisi sur VALIDATION, évalué sur TEST.
  const model = new LogisticModel(featureVersion);
  model.train(split.train.map((r) => r.x), split.train.map((r) => r.y), { trainedAtIso: c.trainedAtIso ?? null as any, datasetFingerprint: ds.fingerprint });
  const valScored: Scored[] = split.validation.map((r) => ({ score: model.predict(r.x), label: r.y }));
  const thr = valScored.length ? pickThreshold(valScored) : 0.5;
  const modelScoredTest: Scored[] = split.test.map((r) => ({ score: model.predict(r.x), label: r.y }));

  const ruleM = evaluateMetrics(ruleScoredTest, 0.5, c.k);
  const modelM = evaluateMetrics(modelScoredTest, thr, c.k);

  const pick = (m: typeof ruleM) => m[c.primaryMetric];
  const rv = pick(ruleM); const mv = pick(modelM);
  const delta = rv == null || mv == null ? null : Number((mv - rv).toFixed(4));
  const beats = delta != null && delta >= c.improvementThreshold;
  const verdict = beats ? 'ML_SHADOW_CANDIDATE' : 'KEEP_RULE_ENGINE';
  reasons.push(beats
    ? `ML dépasse la baseline sur ${c.primaryMetric} (+${delta} ≥ ${c.improvementThreshold}) → candidat SHADOW (aucune activation prod)`
    : `ML ne dépasse pas significativement la baseline (${c.primaryMetric} Δ=${delta ?? 'N/A'} < ${c.improvementThreshold}) → conserver le Rule Engine`);

  return {
    status: 'OK', labelName, featureVersion, datasetFingerprint: ds.fingerprint,
    split: { train: nTrain, validation: split.validation.length, test: nTest },
    rule: ruleM, model: modelM,
    improvement: { metric: c.primaryMetric, delta, thresholdToWin: c.improvementThreshold },
    verdict, reasons, leakageChecks,
  };
}
