import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

export type BankingConfigurationAuditAction =
  | 'CREATED'
  | 'UPDATED'
  | 'ACTIVATED'
  | 'DEACTIVATED'
  | 'ARCHIVED'
  | 'DELETED'
  | 'RESTORED'
  | 'PREVIEWED'
  | 'TEST_EMAIL_REQUESTED';

/**
 * BANKING CONFIGURATION CENTER — Piste d'audit IMMUABLE (insert-only) des actions sur
 * les configurations bancaires. Les valeurs sensibles (IBAN/BIC) y sont TOUJOURS
 * masquées (cf. maskBankingAuditValues) — jamais de coordonnée complète en audit.
 */
@Entity({ name: 'banking_configuration_audits', schema: 'mazadtn' })
@Index(['bankingConfigurationId'])
export class BankingConfigurationAudit {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'banking_configuration_id', type: 'uuid', nullable: true })
  bankingConfigurationId: string | null;

  @Column({ name: 'action', type: 'varchar', length: 40 })
  action: BankingConfigurationAuditAction;

  /** Champs modifiés (noms uniquement). */
  @Column({ name: 'changed_fields', type: 'text', nullable: true })
  changedFields: string | null;

  /** Valeurs avant (masquées) — JSON texte. */
  @Column({ name: 'previous_values', type: 'text', nullable: true })
  previousValues: string | null;

  /** Valeurs après (masquées) — JSON texte. */
  @Column({ name: 'new_values', type: 'text', nullable: true })
  newValues: string | null;

  @Column({ name: 'actor_user_id', type: 'varchar', length: 64, nullable: true })
  actorUserId: string | null;

  @Column({ name: 'actor_role', type: 'varchar', length: 40, nullable: true })
  actorRole: string | null;

  @Column({ name: 'actor_ip', type: 'varchar', length: 64, nullable: true })
  actorIp: string | null;

  @Column({ name: 'actor_user_agent', type: 'varchar', length: 300, nullable: true })
  actorUserAgent: string | null;

  @Column({ name: 'correlation_id', type: 'varchar', length: 64, nullable: true })
  correlationId: string | null;

  @Column({ name: 'reason', type: 'varchar', length: 300, nullable: true })
  reason: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
