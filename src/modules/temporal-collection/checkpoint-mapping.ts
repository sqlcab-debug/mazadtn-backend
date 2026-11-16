import { CHECKPOINTS, HOUR } from './temporal.constants';

/**
 * Rattachement d'un instant de capture à un checkpoint marketing (J-7/J-3/J-1/H-3…),
 * DÉTERMINISTE. On conserve TOUJOURS le capturedAt réel ; le label n'est qu'une étiquette
 * de commodité, jamais une réécriture du temps.
 */
export function hoursToEnd(capturedAtMs: number, auctionEndMs: number | null): number | null {
  if (auctionEndMs == null) return null;
  return (auctionEndMs - capturedAtMs) / HOUR;
}

/** Retourne le label du checkpoint le plus proche si dans sa tolérance, sinon null. */
export function classifyCheckpoint(capturedAtMs: number, auctionEndMs: number | null): string | null {
  if (auctionEndMs == null) return null;
  const h = hoursToEnd(capturedAtMs, auctionEndMs);
  if (h == null || h < 0) return null; // après la fin → pas un checkpoint pré-enchère
  let best: string | null = null; let bestDelta = Infinity;
  for (const c of CHECKPOINTS) {
    const deltaMs = Math.abs((h - c.hoursToEnd) * HOUR);
    if (deltaMs <= c.toleranceMs && deltaMs < bestDelta) { best = c.label; bestDelta = deltaMs; }
  }
  return best;
}

/** Phase d'enchère encodée (aligné sur decision-engine, sans dépendance dure). */
export function auctionPhaseAt(capturedAtMs: number, auctionStartMs: number | null, auctionEndMs: number | null, ended: boolean): string {
  if (ended) return 'ENDED';
  if (auctionStartMs == null) return 'UNKNOWN';
  const toStart = auctionStartMs - capturedAtMs;
  if (toStart > 0) {
    const h = toStart / HOUR;
    if (h <= 24 * 7) return h <= 48 ? 'URGENCY' : 'ACCELERATION';
    return 'DISCOVERY';
  }
  // vente en cours
  if (auctionEndMs != null) {
    const hEnd = (auctionEndMs - capturedAtMs) / HOUR;
    if (hEnd <= 6) return 'FINAL_PUSH';
    if (hEnd <= 48) return 'URGENCY';
  }
  return 'ACCELERATION';
}
