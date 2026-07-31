import type { EventEmitter2 } from '@nestjs/event-emitter';

/**
 * Pont NEUTRE métier → Growth Engine (Sprint G1.0).
 *
 * Le métier émet sur le bus in-process EventEmitter2 (primitive plateforme) via
 * `emitGrowth()`. Il n'importe RIEN du module Growth → découplage total préservé.
 *
 * `emitGrowth` est **fire-and-forget** et **ne lève JAMAIS** (try/catch) :
 *  - EventEmitter2.emit() invoque l'écouteur SANS attendre (l'écouteur async tourne
 *    hors de la pile appelante) → **aucun blocage, aucun ralentissement de l'API**.
 *  - Si le Growth est OFF, l'écouteur sort immédiatement → coût négligeable.
 *  - Placer l'appel APRÈS l'opération métier réussie. Ne modifie aucune règle métier.
 */
export const GROWTH_EVENT_CHANNEL = 'growth.domain-event';

export interface GrowthDomainMessage {
  type: string;
  payload: Record<string, unknown>;
  userId?: string | null;
  correlationId?: string | null;
}

/**
 * G1.3 — Canal neutre secondaire : Smart Alerts signale ses matches ; le consommateur
 * d'activation (Recommendation shadow) l'écoute. Découplage total (alerts n'importe rien
 * de la reco). Fire-and-forget via `emitGrowth`-like ; l'écouteur est gaté par flags.
 */
export const GROWTH_ALERT_MATCHED_CHANNEL = 'growth.alert.matched';

export interface AlertMatchedMessage {
  userId: string;
  lotId?: string | null;
  saleId?: string | null;
  matchId?: string | null;
  ruleId?: string | null;
  priority?: string | null;
  eventType?: string | null;
}

/** Émet un signal neutre (fire-and-forget, ne lève jamais) sur un canal arbitraire. */
export function emitGrowthChannel(
  emitter: EventEmitter2 | undefined | null,
  channel: string,
  message: Record<string, unknown>,
): void {
  try {
    emitter?.emit(channel, message);
  } catch {
    /* jamais bloquant */
  }
}

export function emitGrowth(
  emitter: EventEmitter2 | undefined | null,
  type: string,
  payload: Record<string, unknown>,
  userId?: string | null,
): void {
  try {
    emitter?.emit(GROWTH_EVENT_CHANNEL, {
      type,
      payload,
      userId: userId ?? null,
    } as GrowthDomainMessage);
  } catch {
    /* jamais bloquant pour le métier */
  }
}
