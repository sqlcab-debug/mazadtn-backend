import { INestApplicationContext, Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { ServerOptions } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import IORedis, { Redis } from 'ioredis';

/**
 * RedisIoAdapter — adaptateur Socket.IO adossé à Redis (pub/sub).
 *
 * POURQUOI : les gateways (`bids.gateway`) diffusent les enchères via
 * `server.to('lot:X').emit(...)`. Avec l'adaptateur in-memory par défaut, un
 * broadcast ne touche QUE les clients connectés à la MÊME instance backend →
 * impossible de faire tourner 2+ tâches ECS sans casser le temps réel (une
 * enchère sur la tâche A n'atteint pas les clients de la tâche B).
 *
 * Avec cet adaptateur, chaque `emit` est publié sur Redis et rejoué sur toutes
 * les instances → broadcast cohérent multi-tâches = backend scalable horizontalement.
 *
 * GATÉ : activé UNIQUEMENT si `WS_REDIS_URL` est défini (cf. main.ts). Sans cette
 * variable, le backend garde l'adaptateur in-memory par défaut (comportement
 * historique, mono-instance) — ce fichier est alors inerte. Repli in-memory aussi
 * si Redis est injoignable au démarrage (la dispo prime sur le scaling).
 */
export class RedisIoAdapter extends IoAdapter {
  private static readonly logger = new Logger('RedisIoAdapter');
  private adapterConstructor?: ReturnType<typeof createAdapter>;

  constructor(app: INestApplicationContext) {
    super(app);
  }

  /**
   * Établit les connexions Redis pub/sub. Rejette si Redis est injoignable
   * (borné par connectTimeout + maxRetriesPerRequest) → l'appelant retombe en
   * in-memory. Ne jette JAMAIS le process à cause d'un incident Redis ultérieur
   * (handlers 'error' attachés).
   */
  async connectToRedis(url: string): Promise<void> {
    const opts = {
      lazyConnect: true,
      connectTimeout: 5000,
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
    };
    const pubClient: Redis = new IORedis(url, opts);
    const subClient: Redis = pubClient.duplicate();

    // Un incident Redis en cours de route ne doit jamais crasher le backend.
    pubClient.on('error', (e) =>
      RedisIoAdapter.logger.error(`Redis pub error: ${e?.message}`),
    );
    subClient.on('error', (e) =>
      RedisIoAdapter.logger.error(`Redis sub error: ${e?.message}`),
    );

    await pubClient.connect();
    await subClient.connect();

    this.adapterConstructor = createAdapter(pubClient, subClient);
    RedisIoAdapter.logger.log(
      'Adaptateur Socket.IO Redis connecté (pub/sub) — broadcast multi-instances ACTIF',
    );
  }

  createIOServer(port: number, options?: ServerOptions): any {
    const server = super.createIOServer(port, options);
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }
}
