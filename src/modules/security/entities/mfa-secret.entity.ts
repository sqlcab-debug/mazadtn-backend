/**
 * MfaSecret Entity
 * Stores the TOTP secret and backup codes for each user who enables MFA.
 * The secret field should be encrypted at-rest (AES-256 via DB-level encryption
 * or application-level encrypt before save — see MfaService).
 */
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'mfa_secrets', schema: 'mazadtn' })
export class MfaSecret {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** FK to mazadtn.users */
  @Index({ unique: true })
  @Column({ type: 'uuid', name: 'user_id' })
  userId: string;

  /**
   * Base32-encoded TOTP secret.
   * Store encrypted: AES-256-GCM with key from MFA_ENCRYPTION_KEY env var.
   * The stored value is a JSON string: { iv, encryptedData, authTag }
   */
  @Column({ type: 'text', name: 'secret' })
  secret: string;

  /** Whether MFA has been verified and fully enabled by the user */
  @Column({ type: 'boolean', name: 'is_enabled', default: false })
  isEnabled: boolean;

  /**
   * JSONB array of hashed one-time backup codes.
   * Each code is bcrypt-hashed before storage.
   * Format: string[]
   */
  @Column({ type: 'jsonb', name: 'backup_codes', nullable: true })
  backupCodes?: string[] | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp without time zone' })
  createdAt: Date;

  @UpdateDateColumn({
    name: 'updated_at',
    type: 'timestamp without time zone',
    nullable: true,
  })
  updatedAt?: Date | null;
}
