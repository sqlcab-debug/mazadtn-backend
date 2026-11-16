import { DEFAULT_DEBOUNCE_WINDOW_MS } from './temporal.constants';

/**
 * Debounce / agrégation event-driven (§9/§10) : un burst d'événements ne produit qu'UN
 * snapshot par fenêtre d'agrégation. Modèle « dirty marker » PUR, en mémoire (Redis reste
 * OPTIONNEL — jamais obligatoire). Déterministe : décisions fonction de (lastCapture, dirtySince, now).
 */
export function shouldCaptureAfterEvent(
  lastCaptureMs: number | null,
  windowMs: number = DEFAULT_DEBOUNCE_WINDOW_MS,
  nowMs = 0,
): boolean {
  if (lastCaptureMs == null) return true;                 // jamais capturé → capture
  return nowMs - lastCaptureMs >= windowMs;               // hors fenêtre → nouvelle capture
}

/** Registre « dirty » en mémoire (fallback sans Redis). */
export class DirtyRegistry {
  private dirtySince = new Map<string, number>();
  private lastCapture = new Map<string, number>();

  markDirty(lotId: string, nowMs: number): void {
    if (!this.dirtySince.has(lotId)) this.dirtySince.set(lotId, nowMs);
  }
  isDirty(lotId: string): boolean { return this.dirtySince.has(lotId); }

  /** Lots à capturer : marqués dirty ET hors fenêtre de debounce depuis la dernière capture. */
  dueForCapture(nowMs: number, windowMs: number = DEFAULT_DEBOUNCE_WINDOW_MS): string[] {
    const due: string[] = [];
    for (const lotId of this.dirtySince.keys()) {
      if (shouldCaptureAfterEvent(this.lastCapture.get(lotId) ?? null, windowMs, nowMs)) due.push(lotId);
    }
    return due;
  }
  markCaptured(lotId: string, nowMs: number): void {
    this.lastCapture.set(lotId, nowMs);
    this.dirtySince.delete(lotId);
  }
  size(): number { return this.dirtySince.size; }
}
