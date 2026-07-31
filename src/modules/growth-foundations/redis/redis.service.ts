import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import IORedis, { Redis, RedisOptions } from 'ioredis';
import { GrowthConfigService } from '../config/growth-config.service';

/**
 * RedisService — connexion ioredis **paresseuse**.
 *
 * INVARIANT DE NON-RÉGRESSION : aucune connexion n'est ouverte tant que
 * `workersEnabledAtBoot` est faux (ENV `GROWTH_WORKERS_ENABLED` + Redis configuré).
 * Donc, sans Redis provisionné et flags OFF, l'app démarre sans jamais toucher Redis.
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger('GrowthRedis');
  private client: Redis | null = null;
  private available = false;

  constructor(private readonly config: GrowthConfigService) {}

  private buildOptions(): RedisOptions {
    const o = this.config.getRedisOptions();
    const base: RedisOptions = {
      maxRetriesPerRequest: null, // requis par BullMQ
      enableReadyCheck: true,
      lazyConnect: false,
      retryStrategy: (times) => Math.min(times * 500, 5000), // reconnect auto
      reconnectOnError: () => true,
    };
    if (o.tls) (base as any).tls = {};
    if (o.password) base.password = o.password;
    if (o.host) {
      base.host = o.host;
      base.port = o.port ?? 6379;
    }
    return base;
  }

  /** Retourne la connexion (créée à la 1ʳᵉ demande). null si Redis non configuré. */
  getConnection(): Redis | null {
    if (!this.config.redisConfiguredAtBoot) return null;
    if (this.client) return this.client;
    const o = this.config.getRedisOptions();
    try {
      this.client = o.url ? new IORedis(o.url, this.buildOptions()) : new IORedis(this.buildOptions());
      this.client.on('ready', () => {
        this.available = true;
        this.logger.log('Redis connecté (ready).');
      });
      this.client.on('error', (e) => {
        this.available = false;
        this.logger.warn(`Redis error: ${e?.message}`);
      });
      this.client.on('end', () => (this.available = false));
      return this.client;
    } catch (e: any) {
      this.logger.error(`Création connexion Redis échouée: ${e?.message}`);
      return null;
    }
  }

  /** Duplique la connexion (BullMQ Worker exige une connexion dédiée). */
  duplicate(): Redis | null {
    const c = this.getConnection();
    return c ? c.duplicate() : null;
  }

  async health(): Promise<{ configured: boolean; connected: boolean; latencyMs: number | null }> {
    const configured = this.config.redisConfiguredAtBoot;
    if (!configured) return { configured: false, connected: false, latencyMs: null };
    const c = this.getConnection();
    if (!c) return { configured, connected: false, latencyMs: null };
    try {
      const t0 = Date.now();
      await c.ping();
      return { configured, connected: true, latencyMs: Date.now() - t0 };
    } catch {
      return { configured, connected: false, latencyMs: null };
    }
  }

  get isAvailable(): boolean {
    return this.available;
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.client?.quit();
    } catch {
      /* ignore */
    }
  }
}
