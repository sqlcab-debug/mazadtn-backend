/**
 * BruteForce Entity
 * Tracks failed login attempts per email address or IP address.
 * Used by BruteForceGuard / BruteForceService to enforce rate limiting.
 */
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity({ name: 'brute_force_tracking', schema: 'mazadtn' })
export class BruteForce {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /**
   * The identifier being tracked — either an email address or an IP address.
   * Indexed for fast lookups on every auth attempt.
   */
  @Index()
  @Column({ type: 'varchar', length: 255, name: 'identifier' })
  identifier: string;

  /** Total consecutive failed attempts since last reset */
  @Column({ type: 'int', name: 'attempts', default: 0 })
  attempts: number;

  /** Timestamp of the most recent failed attempt */
  @Column({
    type: 'timestamp without time zone',
    name: 'last_attempt_at',
    nullable: true,
  })
  lastAttemptAt?: Date | null;

  /**
   * If set, the identifier is blocked until this timestamp.
   * Null means not currently blocked.
   */
  @Column({
    type: 'timestamp without time zone',
    name: 'blocked_until',
    nullable: true,
  })
  blockedUntil?: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp without time zone' })
  createdAt: Date;
}
