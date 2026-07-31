import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Job, Worker } from 'bullmq';
import { RedisService } from '../redis/redis.service';
import { GrowthConfigService } from '../config/growth-config.service';
import { QueueProducerService } from './queue-producer.service';
import { IdempotencyService } from '../idempotency/idempotency.service';
import { ALL_QUEUES, QUEUE_PREFIX, QueueName, RETRY_POLICY } from '../growth.constants';

/**
 * QueueConsumerService — Workers BullMQ.
 *
 * En G0.2 : **aucun handler Growth réel** — le worker se contente d'ACK (no-op)
 * et de compter, en respectant le Shadow Mode (aucune action externe). Les vrais
 * handlers seront enregistrés en G1. Créé uniquement si activé au boot + flag ON.
 * Retry (backoff exponentiel) + Dead Letter Queue à l'épuisement.
 */
@Injectable()
export class QueueConsumerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('QueueConsumer');
  private readonly workers = new Map<QueueName, Worker>();
  private readonly processed = new Map<string, number>();

  constructor(
    private readonly redis: RedisService,
    private readonly config: GrowthConfigService,
    private readonly producer: QueueProducerService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.workersEnabledAtBoot) {
      this.logger.log('Workers OFF au boot → aucun Worker créé.');
      return;
    }
    if (!(await this.config.isWorkersFlagEnabled())) {
      this.logger.log('Flag growth.workers.enabled=false → Workers non démarrés.');
      return;
    }
    const conn = this.redis.duplicate();
    if (!conn) {
      this.logger.warn('Redis indisponible → consommateur inactif.');
      return;
    }
    const concurrency = 5;
    for (const name of ALL_QUEUES) {
      const full = `${QUEUE_PREFIX}:${name}`;
      const worker = new Worker(full, (job) => this.process(name, job), {
        connection: this.redis.duplicate()! as any, // mismatch de types ioredis/BullMQ (bénin)
        concurrency,
      });
      worker.on('failed', (job, err) => this.onFailed(name, job, err));
      worker.on('completed', () => this.bump(name));
      this.workers.set(name, worker);
    }
    this.logger.log(`Consommateur actif : ${ALL_QUEUES.length} workers (concurrency=${concurrency}).`);
  }

  /** Traitement d'un job. G0.2 = no-op idempotent + respect du Shadow Mode. */
  private async process(name: QueueName, job: Job): Promise<{ ok: true; shadow: boolean }> {
    // Idempotence : ignore un rejeu déjà traité.
    const key = `job:${name}:${job.id}`;
    if (!(await this.idempotency.acquire(key))) {
      return { ok: true, shadow: false };
    }
    const monitorOnly = await this.config.isMonitorOnly();
    // En G0.2 il n'existe AUCUN handler métier → on ne fait qu'ACK.
    // (En G1, les handlers réels s'exécutent ici ; en shadow, la frontière de
    //  sortie — email/sms/api — reste no-op via GrowthConfig.isCapabilityEnabled.)
    if (monitorOnly) {
      this.logger.debug(`[SHADOW] job ${name}#${job.id} (${job.name}) traité sans action externe.`);
    }
    return { ok: true, shadow: monitorOnly };
  }

  private async onFailed(name: QueueName, job: Job | undefined, err: Error): Promise<void> {
    if (!job) return;
    const exhausted = job.attemptsMade >= RETRY_POLICY.MAX_ATTEMPTS;
    if (exhausted) {
      this.logger.error(`Job ${name}#${job.id} épuisé → DLQ : ${err?.message}`);
      await this.producer.toDlq(name, {
        originalId: job.id,
        name: job.name,
        data: job.data,
        failedReason: err?.message,
        attemptsMade: job.attemptsMade,
      });
    }
  }

  private bump(name: QueueName): void {
    this.processed.set(name, (this.processed.get(name) ?? 0) + 1);
  }

  get processedCounts(): Record<string, number> {
    return Object.fromEntries(this.processed);
  }

  async onModuleDestroy(): Promise<void> {
    for (const w of this.workers.values()) await w.close().catch(() => undefined);
  }
}
