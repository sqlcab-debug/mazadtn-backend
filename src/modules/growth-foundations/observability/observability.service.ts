import { Injectable } from '@nestjs/common';
import { GrowthConfigService } from '../config/growth-config.service';
import { RedisService } from '../redis/redis.service';
import { OutboxService } from '../outbox/outbox.service';
import { QueueProducerService } from '../queue/queue-producer.service';
import { QueueConsumerService } from '../queue/queue-consumer.service';

/**
 * ObservabilityService — agrège l'état des fondations pour le dashboard admin.
 * Lecture seule, ne modifie rien.
 */
@Injectable()
export class ObservabilityService {
  constructor(
    private readonly config: GrowthConfigService,
    private readonly redis: RedisService,
    private readonly outbox: OutboxService,
    private readonly producer: QueueProducerService,
    private readonly consumer: QueueConsumerService,
  ) {}

  async health(): Promise<Record<string, unknown>> {
    const [flags, redis, outbox, queues] = await Promise.all([
      this.config.snapshot(),
      this.redis.health(),
      this.outbox.countByStatus(),
      this.producer.counts(),
    ]);
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
      flags,
      redis,
      outbox,
      queues,
      workers: {
        active: this.producer.isActive,
        processed: this.consumer.processedCounts,
      },
    };
  }
}
