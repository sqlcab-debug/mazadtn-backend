/**
 * Phase 2 — Calendrier marketing d'enchère, ÉVÉNEMENTIEL (basé sur auctionStart/End).
 * Jamais de planification dans le passé (skip). Décalages configurables.
 */
export interface SchedulePhase { phase: string; offsetMinutes: number; anchor: 'start' | 'end'; }

/** Défaut : J-7, J-3, J-1, H-3, H-0.5 (ancrés sur le DÉBUT), POST (fin +60 min). */
export const DEFAULT_PHASES: SchedulePhase[] = [
  { phase: 'J-7', offsetMinutes: -7 * 24 * 60, anchor: 'start' },
  { phase: 'J-3', offsetMinutes: -3 * 24 * 60, anchor: 'start' },
  { phase: 'J-1', offsetMinutes: -1 * 24 * 60, anchor: 'start' },
  { phase: 'H-3', offsetMinutes: -3 * 60, anchor: 'start' },
  { phase: 'H-0.5', offsetMinutes: -30, anchor: 'start' },
  { phase: 'POST', offsetMinutes: 60, anchor: 'end' },
];

export interface ScheduledStep { phase: string; runAt: string | null; skipped: boolean; reason?: string; }

export function computeSchedule(
  auctionStartIso: string | null,
  auctionEndIso: string | null,
  nowMs: number,
  phases: SchedulePhase[] = DEFAULT_PHASES,
): ScheduledStep[] {
  const start = auctionStartIso ? Date.parse(auctionStartIso) : NaN;
  const end = auctionEndIso ? Date.parse(auctionEndIso) : NaN;
  return phases.map((p) => {
    const anchor = p.anchor === 'end' ? end : start;
    if (isNaN(anchor)) return { phase: p.phase, runAt: null, skipped: true, reason: 'ancre absente' };
    const at = anchor + p.offsetMinutes * 60000;
    if (at < nowMs) return { phase: p.phase, runAt: null, skipped: true, reason: 'échéance passée' };
    return { phase: p.phase, runAt: new Date(at).toISOString(), skipped: false };
  });
}
