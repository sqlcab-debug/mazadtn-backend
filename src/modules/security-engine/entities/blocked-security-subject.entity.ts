import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * SPRINT 2 — Blocklist contrôlée (sans enforcement par défaut).
 * Table additive `mazadtn.blocked_security_subjects`. value_hash uniquement (jamais en clair).
 * type ∈ {IP, USER, EMAIL, PHONE, DEVICE, USER_AGENT}.
 */
@Entity({ name: 'blocked_security_subjects', schema: 'mazadtn' })
export class BlockedSecuritySubject {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'type', type: 'varchar', length: 20 })
  type: string;

  @Column({ name: 'value_hash', type: 'varchar', length: 128 })
  valueHash: string;

  @Column({ name: 'value_masked', type: 'varchar', length: 128, nullable: true })
  valueMasked: string | null;

  @Column({ name: 'reason', type: 'text' })
  reason: string;

  @Column({ name: 'active', type: 'boolean', default: true })
  active: boolean;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
