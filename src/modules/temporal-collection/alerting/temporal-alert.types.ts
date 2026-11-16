import { TemporalAlertSeverity, TemporalAlertType } from './temporal-alert.constants';

/**
 * Rapport de cycle temporel + signaux agrégés (fenêtrés) fournis à l'évaluateur d'alertes
 * PUR. Le service calcule ces agrégats (historique/état) ; les règles restent pures.
 */
export interface TemporalCycleReport {
  environment: string;
  component: string;               // 'temporal-collector'
  collectorEnabled: boolean;
  schedulerEnabled: boolean;

  scheduledAtMs: number | null;
  startedAtMs: number;
  endedAtMs: number;
  durationMs: number;
  intervalMs: number;

  eligibleLots: number;
  processedLots: number;
  created: number;
  skipped: number;
  failures: number;

  // Agrégats fenêtrés (calculés par le service, purs pour les règles)
  failuresInWindow: number;
  qualityInconsistentStaleRatio: number; // 0..1
  counterRegressions: number;
  coverageGapMinutes: number | null;
  driftMs: number | null;
  overlap: boolean;
  minutesSinceLastSuccess: number | null;
}

/** Condition évaluée (pure) : active = la condition est vraie MAINTENANT. */
export interface TemporalAlertCondition {
  type: TemporalAlertType;
  active: boolean;
  severity: TemporalAlertSeverity;
  scope: string;                   // stable (ex. 'collector' ou 'lot' générique) — jamais volatile/PII
  reason: string;
  details: Record<string, number | string | boolean | null>; // safe, aucune PII
}

export type TemporalAlertState = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';

export interface TemporalAlertRow {
  id?: string;
  alert_type: TemporalAlertType;
  severity: TemporalAlertSeverity;
  fingerprint: string;
  scope: string;
  state: TemporalAlertState;
  occurrences: number;
  first_seen_at: string;
  last_seen_at: string;
  resolved_at: string | null;
  details: Record<string, unknown>;
}
