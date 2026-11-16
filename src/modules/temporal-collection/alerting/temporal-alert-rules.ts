import { TemporalCycleReport, TemporalAlertCondition } from './temporal-alert.types';
import { TemporalAlertConfig, DEFAULT_TEMPORAL_ALERT_CONFIG, TemporalHealth } from './temporal-alert.constants';

/**
 * Évaluation PURE & DÉTERMINISTE des alertes temporelles (§4-§13). Chaque règle produit une
 * condition `active` calculée uniquement à partir du rapport agrégé. Aucune PII, aucun effet
 * de bord. Le service décide ensuite open/increment/resolve (dedup/hystérésis/persistance).
 */
export function evaluateTemporalAlerts(
  r: TemporalCycleReport,
  cfg: TemporalAlertConfig = DEFAULT_TEMPORAL_ALERT_CONFIG,
): TemporalAlertCondition[] {
  const out: TemporalAlertCondition[] = [];
  const scope = 'collector';

  // §6 COLLECTION_STOPPED — seulement si la collecte est CENSÉE tourner (flags ON).
  {
    const expected = r.collectorEnabled && r.schedulerEnabled;
    const graceMin = (r.intervalMs * cfg.stoppedGraceMultiplier) / 60000;
    const active = expected && r.minutesSinceLastSuccess != null && r.minutesSinceLastSuccess > graceMin;
    out.push({
      type: 'TEMPORAL_COLLECTION_STOPPED', active, severity: 'CRITICAL', scope,
      reason: active ? `aucun cycle réussi depuis ${r.minutesSinceLastSuccess?.toFixed(0)} min (> ${graceMin.toFixed(0)} min)` : 'collecte active ou volontairement désactivée',
      details: { expected, minutesSinceLastSuccess: r.minutesSinceLastSuccess, graceMinutes: Number(graceMin.toFixed(1)) },
    });
  }

  // §7 SNAPSHOT_FAILURE_REPEATED — N échecs dans la fenêtre (pas sur 1 transitoire).
  {
    const active = r.failuresInWindow >= cfg.failureThreshold;
    out.push({
      type: 'SNAPSHOT_FAILURE_REPEATED', active, severity: active ? 'CRITICAL' : 'INFO', scope,
      reason: active ? `${r.failuresInWindow} échecs ≥ seuil ${cfg.failureThreshold}` : 'échecs sous le seuil',
      details: { failuresInWindow: r.failuresInWindow, threshold: cfg.failureThreshold },
    });
  }

  // §8 DATA_QUALITY_DEGRADED — proportion INCONSISTENT/STALE au-dessus du seuil.
  {
    const active = r.qualityInconsistentStaleRatio >= cfg.staleRatioThreshold;
    out.push({
      type: 'DATA_QUALITY_DEGRADED', active, severity: 'WARNING', scope,
      reason: active ? `qualité dégradée ${(r.qualityInconsistentStaleRatio * 100).toFixed(0)}% ≥ ${(cfg.staleRatioThreshold * 100).toFixed(0)}%` : 'qualité acceptable',
      details: { ratio: Number(r.qualityInconsistentStaleRatio.toFixed(3)), threshold: cfg.staleRatioThreshold },
    });
  }

  // §9 COUNTER_REGRESSION — au moins une régression de compteur cumulé (aucune PII).
  {
    const active = r.counterRegressions > 0;
    out.push({
      type: 'COUNTER_REGRESSION', active, severity: 'WARNING', scope,
      reason: active ? `${r.counterRegressions} régression(s) de compteur cumulé` : 'aucune régression',
      details: { count: r.counterRegressions },
    });
  }

  // §10 TEMPORAL_COVERAGE_GAP — gap de collecte > seuil (jamais comblé artificiellement).
  {
    const active = r.coverageGapMinutes != null && r.coverageGapMinutes > cfg.coverageGapMinutes;
    out.push({
      type: 'TEMPORAL_COVERAGE_GAP', active, severity: 'WARNING', scope,
      reason: active ? `gap ${r.coverageGapMinutes?.toFixed(0)} min > ${cfg.coverageGapMinutes} min` : 'couverture continue',
      details: { gapMinutes: r.coverageGapMinutes, threshold: cfg.coverageGapMinutes },
    });
  }

  // §11 SCHEDULER_DRIFT_HIGH — retard de démarrage > seuil.
  {
    const active = r.driftMs != null && r.driftMs > cfg.driftMs;
    out.push({
      type: 'SCHEDULER_DRIFT_HIGH', active, severity: 'WARNING', scope,
      reason: active ? `drift ${(Number(r.driftMs) / 1000).toFixed(0)}s > ${(cfg.driftMs / 1000).toFixed(0)}s` : 'drift acceptable',
      details: { driftMs: r.driftMs, thresholdMs: cfg.driftMs },
    });
  }

  // §12 TEMPORAL_CYCLE_OVERLAP — un cycle démarre alors que le précédent tourne encore.
  {
    out.push({
      type: 'TEMPORAL_CYCLE_OVERLAP', active: r.overlap === true, severity: 'CRITICAL', scope,
      reason: r.overlap ? 'chevauchement de cycles détecté' : 'pas de chevauchement',
      details: { overlap: r.overlap },
    });
  }

  // §13 TEMPORAL_CYCLE_TOO_SLOW — durée/intervalle au-dessus du ratio (pas de valeur fixture).
  {
    const ratio = r.intervalMs > 0 ? r.durationMs / r.intervalMs : 0;
    const active = ratio > cfg.cycleDurationRatio;
    out.push({
      type: 'TEMPORAL_CYCLE_TOO_SLOW', active, severity: active ? 'WARNING' : 'INFO', scope,
      reason: active ? `cycle ${(ratio * 100).toFixed(0)}% de l'intervalle > ${(cfg.cycleDurationRatio * 100).toFixed(0)}%` : 'durée de cycle saine',
      details: { durationMs: r.durationMs, intervalMs: r.intervalMs, ratio: Number(ratio.toFixed(3)) },
    });
  }

  return out;
}

/** Santé globale déterministe (§32/§33). DISABLED si arrêt volontaire ; UNKNOWN si inconnu. */
export function temporalHealthFrom(conditions: TemporalAlertCondition[], collectorEnabled: boolean, schedulerEnabled: boolean): TemporalHealth {
  if (!collectorEnabled || !schedulerEnabled) return 'DISABLED';
  const active = conditions.filter((c) => c.active);
  if (active.some((c) => c.severity === 'CRITICAL')) return 'CRITICAL';
  if (active.some((c) => c.severity === 'WARNING')) return 'DEGRADED';
  return 'HEALTHY';
}
