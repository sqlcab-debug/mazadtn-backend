import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { OutboxStatus } from '../growth.constants';

/**
 * Transactional Outbox — une ligne par événement métier, écrite DANS LA MÊME
 * transaction que l'écriture métier (garantie at-least-once). Le relais la publie
 * ensuite de façon asynchrone. 100 % additif, aucune FK vers le métier.
 */
@Entity({ name: 'growth_outbox_events', schema: 'mazadtn' })
@Index('idx_growth_outbox_status_prio', ['status', 'priority', 'occurredAt'])
@Index('idx_growth_outbox_type', ['eventType'])
@Index('idx_growth_outbox_correlation', ['correlationId'])
export class OutboxEvent {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'event_id', type: 'uuid', unique: true })
  eventId!: string;

  @Column({ name: 'event_type', type: 'varchar', length: 100 })
  eventType!: string;

  @Column({ name: 'event_version', type: 'integer', default: 1 })
  eventVersion!: number;

  @Column({ type: 'jsonb' })
  payload!: Record<string, unknown>;

  @Column({ name: 'metadata', type: 'jsonb', nullable: true })
  metadata!: Record<string, unknown> | null;

  @Column({ type: 'varchar', length: 20, default: OutboxStatus.PENDING })
  status!: OutboxStatus;

  @Column({ type: 'integer', default: 100 })
  priority!: number; // plus petit = plus prioritaire

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt!: Date;

  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt!: Date | null;

  @Column({ name: 'processed_at', type: 'timestamptz', nullable: true })
  processedAt!: Date | null;

  @Column({ name: 'retry_count', type: 'integer', default: 0 })
  retryCount!: number;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError!: string | null;

  @Column({ name: 'correlation_id', type: 'varchar', length: 64, nullable: true })
  correlationId!: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  checksum!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
