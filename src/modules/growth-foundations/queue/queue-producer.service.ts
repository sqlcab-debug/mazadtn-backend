import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Queue } from 'bullmq';
import { RedisService } from '../redis/redis.service';
import { GrowthConfigService } from '../config/growth-config.service';
import { ALL_QUEUES, QUEUE_PREFIX, QueueName, RETRY_POLICY } from '../growth.constants';

/**
 * QueueProducerService — crée les Queues BullMQ **uniquement si activées au boot**.
 * Sans Redis/flag OFF : `add()` est un no-op (retourne null) → zéro effet.
 */
@Injectable()
export class QueueProducerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('QueueProducer');
  private readonly queues = new Map<QueueName, Queue>();
  private readonly dlq = new Map<QueueName, Queue>();
  private active = false;

  constructor(
    private readonly redis: RedisService,
    private readonly config: GrowthConfigService,
  ) {}

  onModuleInit(): void {
    if (!this.config.workersEnabledAtBoot) {
      this.logger.log('Workers OFF au boot → aucune Queue BullMQ créée (aucune connexion Redis).');
      return;
    }
    const connection = this.redis.getConnection();
    if (!connection) {
      this.logger.warn('Redis non disponible → producteur inactif.');
      return;
    }
    for (const name of ALL_QUEUES) {
      const full = `${QUEUE_PREFIX}:${name}`;
      // cast : BullMQ embarque sa propre version des types ioredis (mismatch bénin)
      this.queues.set(name, new Queue(full, { connection: connection as any }));
      this.dlq.set(name, new Queue(`${full}:dlq`, { connection: connection as any }));
    }
    this.active = true;
    this.logger.log(`Producteur actif : ${ALL_QUEUES.length} queues + DLQ.`);
  }

  /** Enfile un job. No-op (null) si inactif. */
  async add(
    name: QueueName,
    jobName: string,
    data: Record<string, unknown>,
    opts?: { priority?: number; jobId?: string },
  ): Promise<string | null> {
    const q = this.queues.get(name);
    if (!this.active || !q) return null;
    const job = await q.add(jobName, data, {
      jobId: opts?.jobId, // idempotence BullMQ (dédup par jobId)
      priority: opts?.priority,
      attempts: RETRY_POLICY.MAX_ATTEMPTS,
      backoff: { type: RETRY_POLICY.BACKOFF_TYPE, delay: RETRY_POLICY.BACKOFF_BASE_MS },
      removeOnComplete: 1000,
      removeOnFail: false, // conservé pour inspection avant DLQ
    });
    return job.id ?? null;
  }

  /** Déplace un job épuisé vers la DLQ dédiée. */
  async toDlq(name: QueueName, payload: Record<string, unknown>): Promise<void> {
    const d = this.dlq.get(name);
    if (d) await d.add('dead', payload, { removeOnComplete: false });
  }

  getQueue(name: QueueName): Queue | undefined {
    return this.queues.get(name);
  }

  get isActive(): boolean {
    return this.active;
  }

  /** Compteurs par queue (observabilité). */
  async counts(): Promise<Record<string, Record<string, number>>> {
    const out: Record<string, Record<string, number>> = {};
    for (const [name, q] of this.queues) {
      try {
        out[name] = (await q.getJobCounts()) as unknown as Record<string, number>;
      } catch {
        out[name] = {};
      }
    }
    return out;
  }

  async onModuleDestroy(): Promise<void> {
    for (const q of this.queues.values()) await q.close().catch(() => undefined);
    for (const d of this.dlq.values()) await d.close().catch(() => undefined);
  }
}
