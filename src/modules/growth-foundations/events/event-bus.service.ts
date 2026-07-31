import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { BaseEvent } from './base-event';
import { GrowthConfigService } from '../config/growth-config.service';

/**
 * EventBusService — bus in-process (EventEmitter2).
 *
 * Publie un `BaseEvent` vers les abonnés locaux. **No-op si Growth OFF.**
 * Ne fait AUCUN appel externe (pas de Redis/BullMQ ici — c'est le rôle du relais/queue).
 * Sûr à charger en permanence : EventEmitter2 est purement en mémoire.
 */
@Injectable()
export class EventBusService {
  private readonly logger = new Logger('EventBus');

  constructor(
    private readonly emitter: EventEmitter2,
    private readonly config: GrowthConfigService,
  ) {}

  /** Publie l'événement aux abonnés `@OnEvent(type)`. Ne lève jamais. */
  async publish(event: BaseEvent): Promise<boolean> {
    try {
      if (!(await this.config.isEnabled())) return false; // gate master
      this.emitter.emit(event.metadata.eventType, event);
      // ⚠️ NE PAS émettre sur 'growth.*' : EventEmitter2 est configuré wildcard:true,
      // donc emit('growth.*') diffuse à TOUS les écouteurs 'growth.<...>' — dont le
      // wiring @OnEvent('growth.domain-event') — qui se réinjecte alors un GenericEvent
      // SANS champ `type` (type=undefined) → BOUCLE d'auto-amplification (incident
      // 2026-07-10 : 3,14 M lignes outbox). Aucun abonné n'utilisait ce canal.
      return true;
    } catch (e: any) {
      this.logger.warn(`publish(${event.metadata.eventType}) échec: ${e?.message}`);
      return false;
    }
  }
}
