/**
 * RefreshToken Entity
 * Stores hashed refresh tokens for secure token rotation.
 * Never stores plaintext tokens — only bcrypt hashes.
 */
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity({ name: 'refresh_tokens', schema: 'mazadtn' })
export class RefreshToken {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** FK to mazadtn.users — not a hard FK to avoid circular deps */
  @Index()
  @Column({ type: 'uuid', name: 'user_id' })
  userId: string;

  /**
   * Bcrypt hash of the refresh token (never store plaintext).
   * Length 255 is sufficient for bcrypt output.
   */
  @Column({ type: 'varchar', length: 255, name: 'token_hash' })
  tokenHash: string;

  @Column({ type: 'timestamp without time zone', name: 'expires_at' })
  expiresAt: Date;

  @Column({ type: 'boolean', name: 'is_revoked', default: false })
  isRevoked: boolean;

  /** Source IP of the client that obtained this token */
  @Column({ type: 'varchar', length: 64, name: 'ip_address', nullable: true })
  ipAddress?: string | null;

  /** User-Agent header for device fingerprinting / anomaly detection */
  @Column({ type: 'varchar', length: 512, name: 'user_agent', nullable: true })
  userAgent?: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp without time zone' })
  createdAt: Date;
}
