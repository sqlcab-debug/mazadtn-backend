import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

export type BankingOutboxStatus = 'PENDING' | 'PROCESSING' | 'RETRY' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

/**
 * BANKING CONFIGURATION CENTER — Outbox de notification bancaire gagnant (fiabilité/reprise).
 * Créé ATOMIQUEMENT avec le payment (dans la même transaction) uniquement quand le centre ET
 * l'e-mail gagnant sont activés. Un worker de reconciliation idempotent le traite : snapshot +
 * e-mail unique. UNIQUE(payment_id,event_type) → idempotence d'enqueue et d'envoi.
 * last_error_code ne contient JAMAIS d'IBAN/BIC (uniquement des codes métier).
 */
@Entity({ name: 'banking_notification_outbox', schema: 'mazadtn' })
@Index(['paymentId', 'eventType'], { unique: true })
@Index(['status', 'nextAttemptAt'])
export class BankingNotificationOutbox {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'payment_id', type: 'uuid' })
  paymentId: string;

  @Column({ name: 'lot_id', type: 'varchar', length: 64, nullable: true })
  lotId: string | null;

  @Column({ name: 'winner_user_id', type: 'varchar', length: 64, nullable: true })
  winnerUserId: string | null;

  @Column({ name: 'event_type', type: 'varchar', length: 40, default: 'winner_banking_email' })
  eventType: string;

  @Column({ name: 'status', type: 'varchar', length: 16, default: 'PENDING' })
  status: BankingOutboxStatus;

  @Column({ name: 'attempt_count', type: 'int', default: 0 })
  attemptCount: number;

  @Column({ name: 'max_attempts', type: 'int', default: 8 })
  maxAttempts: number;

  @Column({ name: 'next_attempt_at', type: 'timestamptz', nullable: true })
  nextAttemptAt: Date | null;

  @Column({ name: 'last_attempt_at', type: 'timestamptz', nullable: true })
  lastAttemptAt: Date | null;

  /** Code métier uniquement (JAMAIS d'IBAN/BIC). */
  @Column({ name: 'last_error_code', type: 'varchar', length: 60, nullable: true })
  lastErrorCode: string | null;

  @Column({ name: 'correlation_id', type: 'varchar', length: 64, nullable: true })
  correlationId: string | null;

  @Column({ name: 'processed_at', type: 'timestamptz', nullable: true })
  processedAt: Date | null;

  @Column({ name: 'version', type: 'int', default: 1 })
  version: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
