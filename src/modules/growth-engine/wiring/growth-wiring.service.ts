import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GROWTH_EVENT_CHANNEL } from '../../../common/growth-events';
import type { GrowthDomainMessage } from '../../../common/growth-events';
import { GrowthConfigService } from '../../growth-foundations/config/growth-config.service';
import { OutboxService } from '../../growth-foundations/outbox/outbox.service';
import { EventBusService } from '../../growth-foundations/events/event-bus.service';
import { QueueProducerService } from '../../growth-foundations/queue/queue-producer.service';
import { GenericEvent } from '../../growth-foundations/events/base-event';
import { EVENT_QUEUE_ROUTING, GrowthEventType, QUEUES } from '../../growth-foundations/growth.constants';
import { ConsentService } from '../consent/consent.service';

/**
 * GrowthWiringService — reçoit les événements métier (bus neutre) et les traite
 * EN SHADOW. Pour chaque événement :
 *   1) gate `growth.enabled` (sort immédiatement si OFF → coût négligeable),
 *   2) construit un BaseEvent + écrit l'Outbox (durable) + publie EventBus + enfile BullMQ (no-op sans Redis),
 *   3) SHADOW WORKER inline : valide schema/version/consentement/flags, retire toute PII,
 *      écrit UNIQUEMENT growth_tracking_events + growth_governance_audit. AUCUNE action externe.
 *
 * L'écouteur est async : `emit()` côté métier retourne sans l'attendre → aucun blocage.
 * Ne lève JAMAIS (tout en try/catch).
 */
@Injectable()
export class GrowthWiringService {
  private readonly logger = new Logger('GrowthWiring');
  private readonly stats = { received: 0, processed: 0, rejected: 0, invalidSchema: 0, piiStripped: 0 };

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly outbox: OutboxService,
    private readonly bus: EventBusService,
    private readonly producer: QueueProducerService,
    private readonly consent: ConsentService,
  ) {}

  @OnEvent(GROWTH_EVENT_CHANNEL, { async: true })
  async onDomainEvent(msg: GrowthDomainMessage): Promise<void> {
    try {
      // 0) GARDE ANTI-RÉENTRÉE : n'accepter qu'un vrai message métier (type string
      // non vide). Rejette tout objet réinjecté par erreur (ex. un GenericEvent sans
      // `type` → type=undefined) qui provoquerait une boucle d'amplification
      // (incident 2026-07-10). Défense en profondeur en complément du fix event-bus.
      if (!msg || typeof msg.type !== 'string' || msg.type.trim() === '') {
        return;
      }
      // 1) GATE — si Growth OFF, sortie immédiate (aucun traitement).
      if (!(await this.config.isEnabled())) return;
      this.stats.received++;

      // 2) BaseEvent + Outbox (durable, at-least-once) + EventBus + BullMQ.
      const event = new GenericEvent({
        eventType: msg.type,
        source: 'domain-wiring',
        userId: msg.userId ?? null,
        correlationId: msg.correlationId ?? undefined,
        payload: msg.payload ?? {},
      });
      await this.outbox.enqueue(event);
      await this.bus.publish(event);
      const queue = EVENT_QUEUE_ROUTING[msg.type as GrowthEventType] ?? QUEUES.GROWTH;
      await this.producer.add(queue, msg.type, { eventId: event.metadata.eventId, payload: event.payload }, { jobId: event.metadata.eventId });

      // 3) SHADOW WORKER inline (fonctionne sans Redis) : validation + écritures growth_*.
      await this.shadowProcess(event.metadata.eventId, msg);
      this.stats.processed++;
    } catch (e: any) {
      this.stats.rejected++;
      this.logger.warn(`onDomainEvent(${msg?.type}) échec (non bloquant): ${e?.message}`);
    }
  }

  private async shadowProcess(eventId: string, msg: GrowthDomainMessage): Promise<void> {
    // Validation schema + version + PII.
    const schemaRow = (await this.ds.query(
      `SELECT schema_json, is_pii_safe, consumers FROM mazadtn.growth_event_schemas WHERE event_type=$1 AND version=1`,
      [msg.type],
    ))?.[0];
    let valid = true;
    let forbidden: string[] = [];
    if (!schemaRow) {
      this.stats.invalidSchema++;
      valid = false;
    } else {
      try {
        const sj = typeof schemaRow.schema_json === 'string' ? JSON.parse(schemaRow.schema_json) : schemaRow.schema_json;
        forbidden = Array.isArray(sj?.forbidden) ? sj.forbidden : [];
      } catch {
        forbidden = [];
      }
    }
    // Retrait de toute PII interdite du payload (défense en profondeur).
    const clean: Record<string, unknown> = {};
    let stripped = 0;
    for (const [k, v] of Object.entries(msg.payload ?? {})) {
      if (forbidden.includes(k)) { stripped++; continue; }
      clean[k] = v;
    }
    if (stripped) this.stats.piiStripped++;

    // Validation consentement (informatif en shadow — jamais bloquant, aucun envoi).
    let consentAds: boolean | null = null;
    if (msg.userId) {
      try { consentAds = await this.consent.hasConsent(msg.userId, 'ads'); } catch { consentAds = null; }
    }

    // Écriture SHADOW — UNIQUEMENT tables growth_* autorisées, AUCUN appel externe.
    await this.ds.query(
      `INSERT INTO mazadtn.growth_tracking_events (event_type, user_id, destination, payload, consent_ok, shadow, status)
       VALUES ($1,$2,'INTERNAL_ANALYTICS',$3,$4,true,'SHADOW')`,
      [msg.type, msg.userId ?? null, JSON.stringify(clean), consentAds === true],
    );
    await this.ds.query(
      `INSERT INTO mazadtn.growth_governance_audit (action, target, details) VALUES ('event_shadow_processed', $1, $2)`,
      [msg.type, JSON.stringify({ eventId, valid, piiStripped: stripped, consentAds })],
    );
  }

  getStats() {
    return { ...this.stats };
  }
}
