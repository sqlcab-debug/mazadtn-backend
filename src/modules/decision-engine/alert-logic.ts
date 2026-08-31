/**
 * Phase 3 — Logique d'alerte PURE : répétition (N occurrences dans une fenêtre) +
 * hystérésis (seuil de déclenchement ≠ seuil de retour) + clé de dédup.
 */
export interface AlertPolicy { minOccurrences: number; windowMs: number; }
export const DEFAULT_ALERT_POLICY: AlertPolicy = { minOccurrences: 3, windowMs: 24 * 3600000 };

export function dedupKey(entityId: string, alertType: string): string {
  return `${alertType}:${entityId}`;
}

/** Ouvre une alerte seulement si ≥minOccurrences dans la fenêtre. Anti-flapping. */
export function shouldOpenAlert(occurrenceTimestampsMs: number[], nowMs: number, policy: AlertPolicy = DEFAULT_ALERT_POLICY): boolean {
  const inWindow = (occurrenceTimestampsMs || []).filter((t) => nowMs - t <= policy.windowMs);
  return inWindow.length >= policy.minOccurrences;
}

/** Résout si la condition a disparu sur toute la fenêtre (seuil de clear distinct). */
export function shouldResolveAlert(lastConditionTrueMs: number | null, nowMs: number, clearMs = 24 * 3600000): boolean {
  if (lastConditionTrueMs == null) return true;
  return nowMs - lastConditionTrueMs >= clearMs;
}
