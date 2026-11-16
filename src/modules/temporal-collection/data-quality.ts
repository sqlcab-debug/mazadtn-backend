import { DataQuality, TemporalSnapshot } from './temporal.types';
import { MONOTONIC_CUMULATIVE } from './counter-semantics';
import { STALE_AFTER_MS } from './temporal.constants';

/**
 * Qualité de données d'un snapshot (§18) : COMPLETE / PARTIAL / STALE / INCONSISTENT + reasons.
 * - INCONSISTENT : régression d'un compteur cumulé monotone vs snapshot précédent (§17).
 * - STALE : mesure trop ancienne par rapport à now.
 * - PARTIAL : champs clés manquants.
 */
const KEY_FIELDS = ['lotViews', 'registrations', 'bidders', 'bids'] as const;

export function assessQuality(
  snap: TemporalSnapshot,
  prev: TemporalSnapshot | null,
  nowMs: number,
): { quality: DataQuality; reasons: string[] } {
  const reasons: string[] = [];

  // Incohérence : compteur cumulé en baisse.
  if (prev) {
    for (const f of MONOTONIC_CUMULATIVE) {
      const a = (prev as any)[f] as number | null;
      const b = (snap as any)[f] as number | null;
      if (a != null && b != null && b < a) reasons.push(`COUNTER_REGRESSION:${f}(${a}->${b})`);
    }
  }
  const inconsistent = reasons.length > 0;

  // Fraîcheur.
  const stale = nowMs - snap.capturedAt > STALE_AFTER_MS;
  if (stale) reasons.push('STALE');

  // Complétude.
  const missing = KEY_FIELDS.filter((f) => (snap as any)[f] == null);
  if (missing.length) reasons.push(`MISSING:${missing.join(',')}`);

  let quality: DataQuality;
  if (inconsistent) quality = 'INCONSISTENT';
  else if (stale) quality = 'STALE';
  else if (missing.length) quality = 'PARTIAL';
  else quality = 'COMPLETE';

  return { quality, reasons };
}
