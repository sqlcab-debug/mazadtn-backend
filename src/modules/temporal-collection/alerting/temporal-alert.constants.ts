/**
 * Phase 5C-PROD remediation — seuils d'alerting temporel CENTRALISÉS & configurables (§14).
 * Défauts prudents ; surchargables via env (naming `TEMPORAL_ALERT_*`). Aucune valeur liée
 * aux fixtures. L'évaluation ne tourne que si la collecte temporelle est activée (§15).
 */
export type TemporalAlertSeverity = 'INFO' | 'WARNING' | 'CRITICAL';

export type TemporalAlertType =
  | 'TEMPORAL_COLLECTION_STOPPED'
  | 'SNAPSHOT_FAILURE_REPEATED'
  | 'DATA_QUALITY_DEGRADED'
  | 'COUNTER_REGRESSION'
  | 'TEMPORAL_COVERAGE_GAP'
  | 'SCHEDULER_DRIFT_HIGH'
  | 'TEMPORAL_CYCLE_OVERLAP'
  | 'TEMPORAL_CYCLE_TOO_SLOW';

export const TEMPORAL_ALERT_TYPES: TemporalAlertType[] = [
  'TEMPORAL_COLLECTION_STOPPED', 'SNAPSHOT_FAILURE_REPEATED', 'DATA_QUALITY_DEGRADED',
  'COUNTER_REGRESSION', 'TEMPORAL_COVERAGE_GAP', 'SCHEDULER_DRIFT_HIGH',
  'TEMPORAL_CYCLE_OVERLAP', 'TEMPORAL_CYCLE_TOO_SLOW',
];

export interface TemporalAlertConfig {
  failureThreshold: number;       // TEMPORAL_ALERT_FAILURE_THRESHOLD — failures dans la fenêtre → alerte
  failureWindowMs: number;        // TEMPORAL_ALERT_FAILURE_WINDOW
  staleRatioThreshold: number;    // TEMPORAL_ALERT_STALE_THRESHOLD — proportion INCONSISTENT/STALE
  coverageGapMinutes: number;     // TEMPORAL_ALERT_COVERAGE_GAP_MINUTES
  driftMs: number;                // TEMPORAL_ALERT_DRIFT_MS
  cycleDurationRatio: number;     // TEMPORAL_ALERT_CYCLE_DURATION_RATIO — durée/intervalle
  stoppedGraceMultiplier: number; // COLLECTION_STOPPED : nb d'intervalles ratés tolérés
}

const num = (k: string, d: number) => {
  const v = process.env[k];
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) ? n : d;
};

export function loadTemporalAlertConfig(): TemporalAlertConfig {
  return {
    failureThreshold: num('TEMPORAL_ALERT_FAILURE_THRESHOLD', 3),
    failureWindowMs: num('TEMPORAL_ALERT_FAILURE_WINDOW_MS', 3 * 3600000),
    staleRatioThreshold: num('TEMPORAL_ALERT_STALE_THRESHOLD', 0.5),
    coverageGapMinutes: num('TEMPORAL_ALERT_COVERAGE_GAP_MINUTES', 90),
    driftMs: num('TEMPORAL_ALERT_DRIFT_MS', 5 * 60000),
    cycleDurationRatio: num('TEMPORAL_ALERT_CYCLE_DURATION_RATIO', 0.5),
    stoppedGraceMultiplier: num('TEMPORAL_ALERT_STOPPED_GRACE_MULTIPLIER', 2),
  };
}

export const DEFAULT_TEMPORAL_ALERT_CONFIG: TemporalAlertConfig = loadTemporalAlertConfig();

/** Santé globale de la collecte (§32). DISABLED ≠ CRITICAL si arrêt volontaire (§32/§33). */
export type TemporalHealth = 'HEALTHY' | 'DEGRADED' | 'CRITICAL' | 'DISABLED' | 'UNKNOWN';
