import { DeltaResult, TemporalSnapshot } from './temporal.types';
import { MONOTONIC_CUMULATIVE } from './counter-semantics';
import { HOUR } from './temporal.constants';

const FIELDS = ['lotViews', 'uniqueVisitors', 'favorites', 'registrations', 'bidders', 'bids'] as const;

/**
 * Delta entre deux snapshots (§16). Une BAISSE d'un compteur cumulé monotone est signalée
 * comme régression (§17) — JAMAIS transformée silencieusement en 0 ni utilisée telle quelle
 * comme feature normale.
 */
export function computeDelta(prev: TemporalSnapshot, next: TemporalSnapshot): DeltaResult {
  const deltas: Record<string, number | null> = {};
  const regressions: string[] = [];
  for (const f of FIELDS) {
    const a = (prev as any)[f] as number | null;
    const b = (next as any)[f] as number | null;
    if (a == null || b == null) { deltas[f] = null; continue; }
    const d = b - a;
    if (d < 0 && MONOTONIC_CUMULATIVE.includes(f)) {
      regressions.push(f);
      deltas[f] = null; // valeur non fiable → N/A, pas un delta silencieux
    } else {
      deltas[f] = d;
    }
  }
  return { fromAt: prev.capturedAt, toAt: next.capturedAt, hours: (next.capturedAt - prev.capturedAt) / HOUR, deltas, regressions };
}
