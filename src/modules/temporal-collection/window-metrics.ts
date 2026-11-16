import { TemporalSnapshot, WindowMetric, VelocityResult } from './temporal.types';
import { pickAsOf } from './as-of';
import { MONOTONIC_CUMULATIVE } from './counter-semantics';
import { HOUR } from './temporal.constants';

/**
 * Métriques FENÊTRÉES dérivées HONNÊTEMENT (§14) : viewsLastNh = cumulatif(now) −
 * cumulatif(AS-OF now−N h). Calculable seulement s'il existe un snapshot antérieur
 * couvrant la fenêtre — sinon `null` + reason (jamais un chiffre inventé).
 */
export function windowMetric(snapshots: TemporalSnapshot[], field: string, windowMs: number, nowMs: number): WindowMetric {
  if (!MONOTONIC_CUMULATIVE.includes(field)) {
    return { field, windowMs, value: null, reason: 'NON_CUMULATIVE' };
  }
  const cur = pickAsOf(snapshots, nowMs);
  const past = pickAsOf(snapshots, nowMs - windowMs);
  if (!cur || (cur as any)[field] == null) return { field, windowMs, value: null, reason: 'NO_CURRENT' };
  // AS-OF(now−window) : s'il n'existe aucun snapshot ≤ (now−window), la fenêtre n'est pas
  // honnêtement couverte → null (jamais un chiffre inventé).
  if (!past || (past as any)[field] == null) return { field, windowMs, value: null, reason: 'WINDOW_NOT_COVERED' };
  const v = (cur as any)[field] - (past as any)[field];
  return { field, windowMs, value: v < 0 ? null : v, reason: v < 0 ? 'COUNTER_REGRESSION' : undefined };
}

/** Vélocité déterministe = delta cumulatif sur la fenêtre / heures (§15). Pas de ML. */
export function velocity(snapshots: TemporalSnapshot[], field: string, windowMs: number, nowMs: number): VelocityResult {
  const w = windowMetric(snapshots, field, windowMs, nowMs);
  if (w.value == null) return { field, perHour: null };
  const hours = windowMs / HOUR;
  return { field, perHour: hours > 0 ? Number((w.value / hours).toFixed(4)) : null };
}
