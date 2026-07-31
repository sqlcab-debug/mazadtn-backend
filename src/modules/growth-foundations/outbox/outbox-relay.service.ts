import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { OutboxService } from './outbox.service';
import { OutboxEvent } from './outbox-event.entity';
import { EventBusService } from '../events/event-bus.service';
import { GenericEvent } from '../events/base-event';
import { QueueProducerService } from '../queue/queue-producer.service';
import { GrowthConfigService } from '../config/growth-config.service';
import {
  EVENT_QUEUE_ROUTING,
  GrowthEventType,
  QUEUES,
} from '../growth.constants';

/**
 * OutboxRelayService — publie les événements PENDING de façon asynchrone.
 *
 * INVARIANT : ne DÉMARRE PAS si `GROWTH_OUTBOX_RELAY_ENABLED != true` (ENV) →
 * aucun timer, aucun polling. Même démarré, chaque tick re-vérifie les flags
 * runtime et ne fait rien si Growth OFF. Aucun impact sur les requêtes HTTP.
 */
@Injectable()
export class OutboxRelayService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('OutboxRelay');
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly POLL_MS = 3000;
  private readonly BATCH = 50;
  private readonly STUCK_MS = 60000;

  constructor(
    private readonly outbox: OutboxService,
    private readonly bus: EventBusService,
    private readonly producer: QueueProducerService,
    private readonly config: GrowthConfigService,
  ) {}

  onModuleInit(): void {
    if (!this.config.outboxRelayEnabledAtBoot) {
      this.logger.log('Relais Outbox OFF au boot (ENV) → aucun polling.');
      return;
    }
    this.timer = setInterval(() => void this.tick(), this.POLL_MS);
    this.logger.log(`Relais Outbox démarré (poll ${this.POLL_MS}ms).`);
  }

  private async tick(): Promise<void> {
    if (this.running) return; // pas de chevauchement
    this.running = true;
    try {
      if (!(await this.config.isEnabled())) return;
      if (!(await this.config.isOutboxRelayFlagEnabled())) return;

      await this.outbox.reclaimStuck(this.STUCK_MS);
      const batch = await this.outbox.claimBatch(this.BATCH);
      for (const row of batch) {
        try {
          await this.dispatch(row);
          await this.outbox.markProcessed(row.id);
        } catch (e: any) {
          await this.outbox.markFailed(row, e?.message || 'dispatch error');
        }
      }
    } catch (e: any) {
      this.logger.warn(`tick échec: ${e?.message}`);
    } finally {
      this.running = false;
    }
  }

  private async dispatch(row: OutboxEvent): Promise<void> {
    const event = new GenericEvent({
      eventId: row.eventId,
      eventType: row.eventType,
      eventVersion: row.eventVersion,
      occurredAt: (row.occurredAt ?? new Date()).toISOString(),
      correlationId: row.correlationId ?? row.eventId,
      payload: row.payload,
    });
    // 1) Bus in-process (abonnés locaux @OnEvent)
    await this.bus.publish(event);
    // 2) Queue BullMQ (asynchrone / durable) — no-op si workers OFF
    const queue =
      EVENT_QUEUE_ROUTING[row.eventType as GrowthEventType] ?? QUEUES.GROWTH;
    await this.producer.add(
      queue,
      row.eventType,
      { eventId: row.eventId, payload: row.payload },
      { jobId: row.eventId }, // idempotence par jobId
    );
  }

  /**
   * RÉTENTION (2026-07-10) : purge quotidienne des lignes PROCESSED de +7 jours,
   * pour que l'outbox reste petite en fonctionnement normal. Indépendant du relais
   * (tourne même si le relais est OFF ; DELETE no-op si la table est vide).
   */
  @Cron('0 3 * * *') // 03:00 UTC chaque jour
  async purgeRetention(): Promise<void> {
    try {
      const n = await this.outbox.purgeProcessed(7);
      if (n) this.logger.log(`Rétention outbox : ${n} ligne(s) PROCESSED purgée(s).`);
    } catch (e: any) {
      this.logger.warn(`purgeRetention échec (non bloquant): ${e?.message}`);
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
