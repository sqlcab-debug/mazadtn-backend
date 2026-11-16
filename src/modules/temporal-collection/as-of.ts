import { TemporalSnapshot } from './temporal.types';

/**
 * Sémantique AS-OF (§6) : retourne le DERNIER snapshot réellement connu à `tsMs`
 * (capturedAt <= tsMs). Ne fabrique JAMAIS l'état présent en prétendant qu'il existait
 * dans le passé. Si aucun snapshot n'existe avant tsMs → null.
 */
export function pickAsOf(snapshots: TemporalSnapshot[], tsMs: number): TemporalSnapshot | null {
  let best: TemporalSnapshot | null = null;
  for (const s of snapshots) {
    if (s.capturedAt <= tsMs && (best == null || s.capturedAt > best.capturedAt)) best = s;
  }
  return best;
}
