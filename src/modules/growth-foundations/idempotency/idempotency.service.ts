import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import { RedisService } from '../redis/redis.service';

/**
 * IdempotencyService — protection contre les doublons / rejeux.
 *
 * `acquire(key)` = "SET NX EX" distribué sur Redis (verrou atomique + TTL).
 * Sans Redis (workers OFF), retombe sur un cache mémoire local best-effort
 * (suffisant car sans Redis il n'y a de toute façon pas de workers concurrents).
 */
@Injectable()
export class IdempotencyService {
  private readonly logger = new Logger('Idempotency');
  private readonly local = new Map<string, number>(); // fallback mémoire (key → exp)
  private readonly DEFAULT_TTL_S = 24 * 3600;

  constructor(private readonly redis: RedisService) {}

  hash(input: unknown): string {
    return crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex');
  }

  /**
   * Tente de réserver la clé. `true` = première fois (à traiter), `false` = doublon.
   */
  async acquire(key: string, ttlSeconds = this.DEFAULT_TTL_S): Promise<boolean> {
    const conn = this.redis.getConnection();
    if (conn) {
      try {
        const res = await conn.set(`idem:${key}`, '1', 'EX', ttlSeconds, 'NX');
        return res === 'OK';
      } catch (e: any) {
        this.logger.warn(`acquire(${key}) Redis échec: ${e?.message} → fallback mémoire`);
      }
    }
    // Fallback mémoire
    const now = Date.now();
    this.gc(now);
    const exp = this.local.get(key);
    if (exp && exp > now) return false;
    this.local.set(key, now + ttlSeconds * 1000);
    return true;
  }

  /** Libère explicitement une clé (rare — ex. rollback d'un traitement). */
  async release(key: string): Promise<void> {
    const conn = this.redis.getConnection();
    if (conn) {
      try {
        await conn.del(`idem:${key}`);
      } catch {
        /* ignore */
      }
    }
    this.local.delete(key);
  }

  private gc(now: number): void {
    if (this.local.size < 5000) return;
    for (const [k, exp] of this.local) if (exp <= now) this.local.delete(k);
  }
}
