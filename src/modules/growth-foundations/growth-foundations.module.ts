import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SettingsModule } from '../settings/settings.module';
import { SecurityModule } from '../security/security.module';
import { OutboxEvent } from './outbox/outbox-event.entity';
import { GrowthConfigService } from './config/growth-config.service';
import { EventBusService } from './events/event-bus.service';
import { OutboxService } from './outbox/outbox.service';
import { OutboxRelayService } from './outbox/outbox-relay.service';
import { RedisService } from './redis/redis.service';
import { QueueProducerService } from './queue/queue-producer.service';
import { QueueConsumerService } from './queue/queue-consumer.service';
import { IdempotencyService } from './idempotency/idempotency.service';
import { ObservabilityService } from './observability/observability.service';
import { ReplayService } from './replay/replay.service';
import { GrowthAuditService } from './audit/growth-audit.service';
import { GrowthAdminController } from './growth-admin.controller';

/**
 * GrowthFoundationsModule — fondations event-driven (Sprint G0.2).
 *
 * 100 % ADDITIF et DÉSACTIVABLE. Chargé en permanence (providers légers) mais
 * INERTE tant que les gates de boot (ENV) + flags runtime sont OFF :
 *  - aucune connexion Redis (RedisService lazy ; Producer/Consumer no-op),
 *  - aucun polling (Relay non démarré si ENV OFF),
 *  - aucune écriture outbox (OutboxService.enqueue no-op si Growth OFF),
 *  - aucun couplage aux modules métier (le métier n'importe RIEN d'ici).
 *
 * L'EventEmitter2 est en mémoire (aucun effet externe). Le contrôleur admin
 * n'expose que `/api/admin/growth/*` (ADMIN/SUPER_ADMIN + MFA sur mutations).
 */
@Module({
  imports: [
    ConfigModule,
    EventEmitterModule.forRoot({ wildcard: true, delimiter: '.' }),
    TypeOrmModule.forFeature([OutboxEvent]),
    SettingsModule,
    SecurityModule, // pour RolesGuard + MfaEnforcementGuard
  ],
  controllers: [GrowthAdminController],
  providers: [
    GrowthConfigService,
    EventBusService,
    OutboxService,
    OutboxRelayService,
    RedisService,
    QueueProducerService,
    QueueConsumerService,
    IdempotencyService,
    ObservabilityService,
    ReplayService,
    GrowthAuditService,
  ],
  exports: [OutboxService, EventBusService, GrowthConfigService, GrowthAuditService, QueueProducerService],
})
export class GrowthFoundationsModule {}
