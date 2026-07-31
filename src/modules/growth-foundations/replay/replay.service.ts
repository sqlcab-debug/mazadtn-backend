import { Injectable } from '@nestjs/common';
import { Between } from 'typeorm';
import { OutboxService } from '../outbox/outbox.service';
import { OutboxEvent } from '../outbox/outbox-event.entity';
import { OutboxStatus } from '../growth.constants';

/**
 * ReplayService — repasse des lignes d'outbox en PENDING pour re-dispatch par le
 * relais. Rejeu idempotent côté consommateurs (jobId = eventId). Toujours audité
 * par l'appelant (contrôleur). N'invente aucun événement : ne rejoue que l'existant.
 */
@Injectable()
export class ReplayService {
  constructor(private readonly outbox: OutboxService) {}

  private async requeue(where: Record<string, unknown>): Promise<number> {
    const res = await this.outbox.repository
      .createQueryBuilder()
      .update(OutboxEvent)
      .set({ status: OutboxStatus.PENDING, retryCount: 0, lastError: null, processedAt: null })
      .where(where)
      .execute();
    return res.affected ?? 0;
  }

  /** Rejoue un événement précis (par eventId). */
  replayEvent(eventId: string): Promise<number> {
    return this.requeue({ eventId });
  }

  /** Rejoue tous les événements d'un type. */
  replayType(eventType: string): Promise<number> {
    return this.requeue({ eventType });
  }

  /** Rejoue une période (occurred_at ∈ [from,to]), optionnellement filtrée par type. */
  async replayPeriod(from: Date, to: Date, eventType?: string): Promise<number> {
    const where: Record<string, unknown> = { occurredAt: Between(from, to) };
    if (eventType) where.eventType = eventType;
    return this.requeue(where);
  }

  /** Rejoue les événements liés à un correlationId (flux d'un utilisateur/vente). */
  replayCorrelation(correlationId: string): Promise<number> {
    return this.requeue({ correlationId });
  }

  /** Ne rejoue QUE les morts (DEAD) — réinjection ciblée après correction. */
  replayDeadLetters(): Promise<number> {
    return this.requeue({ status: OutboxStatus.DEAD });
  }
}
