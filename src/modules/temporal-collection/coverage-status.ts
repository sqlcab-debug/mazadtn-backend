import { CheckpointCoverage, CollectionStatus, TemporalCoverage } from './temporal.types';
import { CORE_CHECKPOINTS, DAY } from './temporal.constants';
import { DEFAULT_DATA_MINIMUMS } from '../ml-readiness/dataset-readiness';

/**
 * Statut de collecte + couverture temporelle (§38/§39/§40/§45), DÉTERMINISTE.
 * IMPORTANT (§37/§45) : SUFFICIENT_FOR_EVALUATION n'est JAMAIS déclaré simplement parce que
 * le scheduler tourne — il exige d'atteindre les seuils GATE 6 réels (volume + historique).
 */
export interface CoverageInputs {
  snapshotCount: number;
  lotsCovered: number;
  eligibleLots: number;
  firstSnapshotAt: number | null;
  latestSnapshotAt: number | null;
  nowMs: number;
  checkpoints: CheckpointCoverage[];
  qualityIssues: number;
}

export function computeCoverage(i: CoverageInputs): TemporalCoverage {
  const historyDays = i.firstSnapshotAt != null && i.latestSnapshotAt != null
    ? Math.max(0, Math.round((i.latestSnapshotAt - i.firstSnapshotAt) / DAY)) : 0;

  const temporalCoveragePercent = i.eligibleLots > 0
    ? Number(((i.lotsCovered / i.eligibleLots) * 100).toFixed(1)) : 0;

  const coreCov = i.checkpoints.filter((c) => CORE_CHECKPOINTS.includes(c.label));
  const avgCore = coreCov.length ? coreCov.reduce((s, c) => s + c.pct, 0) / coreCov.length : 0;

  let status: CollectionStatus;
  if (i.snapshotCount === 0) status = 'NOT_STARTED';
  else if (
    i.snapshotCount >= DEFAULT_DATA_MINIMUMS.minSamples &&
    historyDays >= DEFAULT_DATA_MINIMUMS.minHistoryDays &&
    avgCore >= 60
  ) status = 'SUFFICIENT_FOR_EVALUATION';
  else if (historyDays >= 7 && i.snapshotCount >= 50) status = 'PARTIAL';
  else status = 'COLLECTING';

  return {
    snapshotCount: i.snapshotCount,
    lotsCovered: i.lotsCovered,
    firstSnapshotAt: i.firstSnapshotAt,
    latestSnapshotAt: i.latestSnapshotAt,
    historyDays,
    temporalCoveragePercent,
    checkpoints: i.checkpoints,
    status,
    qualityIssues: i.qualityIssues,
  };
}
