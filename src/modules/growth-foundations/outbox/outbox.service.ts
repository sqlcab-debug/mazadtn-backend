import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { OutboxEvent } from './outbox-event.entity';
import { BaseEvent } from '../events/base-event';
import { GrowthConfigService } from '../config/growth-config.service';
import { OutboxStatus, RETRY_POLICY } from '../growth.constants';

/**
 * OutboxService — écriture transactionnelle + claim/statuts pour le relais.
 *
 * `enqueue()` est le SEUL point d'entrée que le métier appellera (en G1),
 * DANS SA transaction : `enqueue(event, tx.manager)`. En G0.2 : aucun wiring
 * métier → l'outbox reste vide en production tant que Growth est OFF.
 *
 * INVARIANT : si Growth est OFF, `enqueue()` NE FAIT RIEN (retourne null).
 */
@Injectable()
export class OutboxService {
  private readonly logger = new Logger('Outbox');

  constructor(
    @InjectRepository(OutboxEvent) private readonly repo: Repository<OutboxEvent>,
    private readonly config: GrowthConfigService,
  ) {}

  /**
   * Insère un événement PENDING. Transactionnel si `manager` fourni.
   * No-op (null) si Growth désactivé.
   */
  async enqueue(event: BaseEvent, manager?: EntityManager): Promise<OutboxEvent | null> {
    if (!(await this.config.isEnabled())) return null; // gate — aucun effet si OFF
    const row: Partial<OutboxEvent> = {
      eventId: event.metadata.eventId,
      eventType: event.metadata.eventType,
      eventVersion: event.metadata.eventVersion,
      payload: event.payload as Record<string, unknown>,
      metadata: event.metadata as unknown as Record<string, unknown>,
      status: OutboxStatus.PENDING,
      occurredAt: new Date(event.metadata.occurredAt),
      correlationId: event.metadata.correlationId,
      checksum: event.checksum(),
      priority: 100,
    };
    const repo = manager ? manager.getRepository(OutboxEvent) : this.repo;
    try {
      return await repo.save(repo.create(row));
    } catch (e: any) {
      // Collision eventId (rejeu) → déjà présent, idempotent.
      if (String(e?.message).includes('duplicate') || e?.code === '23505') {
        this.logger.debug(`enqueue: eventId déjà présent (${event.metadata.eventId})`);
        return null;
      }
      throw e;
    }
  }

  /**
   * Réclame atomiquement un lot de PENDING → PROCESSING (FOR UPDATE SKIP LOCKED).
   * Concurrence-safe entre plusieurs instances de relais.
   */
  async claimBatch(limit: number): Promise<OutboxEvent[]> {
    return this.repo.manager.transaction(async (tx) => {
      const rows: OutboxEvent[] = await tx
        .createQueryBuilder(OutboxEvent, 'o')
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .where('o.status = :s', { s: OutboxStatus.PENDING })
        .orderBy('o.priority', 'ASC')
        .addOrderBy('o.occurred_at', 'ASC')
        .limit(limit)
        .getMany();
      if (!rows.length) return [];
      const ids = rows.map((r) => r.id);
      await tx.update(
        OutboxEvent,
        { id: In(ids) },
        { status: OutboxStatus.PROCESSING, publishedAt: new Date() },
      );
      return rows;
    });
  }

  async markProcessed(id: string): Promise<void> {
    await this.repo.update(id, {
      status: OutboxStatus.PROCESSED,
      processedAt: new Date(),
      lastError: null,
    });
  }

  /** Échec : incrémente le compteur ; repasse PENDING pour retry, ou DEAD si épuisé. */
  async markFailed(row: OutboxEvent, error: string): Promise<void> {
    const retry = (row.retryCount ?? 0) + 1;
    const dead = retry >= RETRY_POLICY.MAX_ATTEMPTS;
    await this.repo.update(row.id, {
      status: dead ? OutboxStatus.DEAD : OutboxStatus.PENDING,
      retryCount: retry,
      lastError: (error || '').slice(0, 2000),
    });
    if (dead) this.logger.error(`Outbox DEAD (${row.eventType} ${row.eventId}): ${error}`);
  }

  /** Requeue d'une ligne PROCESSING bloquée (crash) au-delà d'un âge. */
  async reclaimStuck(olderThanMs: number): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanMs);
    const res = await this.repo
      .createQueryBuilder()
      .update(OutboxEvent)
      .set({ status: OutboxStatus.PENDING })
      .where('status = :s AND published_at < :c', { s: OutboxStatus.PROCESSING, c: cutoff })
      .execute();
    return res.affected ?? 0;
  }

  /**
   * Rétention : supprime les lignes déjà traitées (PROCESSED) au-delà d'un âge.
   * Empêche l'outbox de gonfler indéfiniment en fonctionnement normal. Retourne
   * le nombre de lignes supprimées. Ne touche JAMAIS aux PENDING/PROCESSING/DEAD.
   */
  async purgeProcessed(olderThanDays: number): Promise<number> {
    const res = await this.repo
      .createQueryBuilder()
      .delete()
      .from(OutboxEvent)
      .where('status = :s', { s: OutboxStatus.PROCESSED })
      .andWhere("processed_at < NOW() - (:days || ' days')::interval", {
        days: String(Math.max(1, Math.floor(olderThanDays))),
      })
      .execute();
    return res.affected ?? 0;
  }

  // ─── Observabilité / Replay ───
  async countByStatus(): Promise<Record<string, number>> {
    const rows = await this.repo
      .createQueryBuilder('o')
      .select('o.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy('o.status')
      .getRawMany();
    const out: Record<string, number> = {};
    for (const r of rows) out[r.status] = Number(r.count);
    return out;
  }

  get repository(): Repository<OutboxEvent> {
    return this.repo;
  }
}
