import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  Index,
} from 'typeorm';

/**
 * BANKING CONFIGURATION CENTER — Coordonnées bancaires officielles administrables.
 *
 * Source de vérité UNIQUE des coordonnées envoyées dans l'e-mail gagnant. Aucune
 * coordonnée n'est codée en dur ailleurs. Une seule configuration ACTIVE à la fois
 * (index unique partiel). Les demandes de paiement figent leurs coordonnées dans un
 * snapshot immuable (cf. PaymentBankingSnapshot) → un changement de banque n'affecte
 * jamais un gagnant déjà notifié.
 */
export type BankingConfigurationStatus = 'DRAFT' | 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';

@Entity({ name: 'banking_configurations', schema: 'mazadtn' })
@Index(['status'])
export class BankingConfiguration {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'status', type: 'varchar', length: 16, default: 'DRAFT' })
  status: BankingConfigurationStatus;

  /** Miroir booléen du statut ACTIVE (index unique partiel : une seule active). */
  @Column({ name: 'is_active', type: 'boolean', default: false })
  isActive: boolean;

  @Column({ name: 'beneficiary_name', type: 'varchar', length: 200, nullable: true })
  beneficiaryName: string | null;

  @Column({ name: 'bank_name', type: 'varchar', length: 200, nullable: true })
  bankName: string | null;

  @Column({ name: 'bank_branch', type: 'varchar', length: 200, nullable: true })
  bankBranch: string | null;

  @Column({ name: 'iban', type: 'varchar', length: 60, nullable: true })
  iban: string | null;

  @Column({ name: 'bic_swift', type: 'varchar', length: 20, nullable: true })
  bicSwift: string | null;

  @Column({ name: 'bank_address', type: 'varchar', length: 300, nullable: true })
  bankAddress: string | null;

  @Column({ name: 'country_code', type: 'varchar', length: 2, nullable: true })
  countryCode: string | null;

  @Column({ name: 'currency_code', type: 'varchar', length: 3, nullable: true })
  currencyCode: string | null;

  @Column({ name: 'account_reference_label', type: 'varchar', length: 120, nullable: true })
  accountReferenceLabel: string | null;

  @Column({ name: 'account_reference_prefix', type: 'varchar', length: 40, nullable: true })
  accountReferencePrefix: string | null;

  @Column({ name: 'account_reference_pattern', type: 'varchar', length: 200, nullable: true })
  accountReferencePattern: string | null;

  @Column({ name: 'account_reference_example', type: 'varchar', length: 120, nullable: true })
  accountReferenceExample: string | null;

  @Column({ name: 'accounting_email', type: 'varchar', length: 200, nullable: true })
  accountingEmail: string | null;

  @Column({ name: 'accounting_phone', type: 'varchar', length: 60, nullable: true })
  accountingPhone: string | null;

  @Column({ name: 'payment_deadline_hours', type: 'int', default: 360 })
  paymentDeadlineHours: number;

  @Column({ name: 'payment_instructions', type: 'text', nullable: true })
  paymentInstructions: string | null;

  @Column({ name: 'proof_upload_instructions', type: 'text', nullable: true })
  proofUploadInstructions: string | null;

  @Column({ name: 'buyer_portal_instructions', type: 'text', nullable: true })
  buyerPortalInstructions: string | null;

  @Column({ name: 'valid_from', type: 'timestamptz', nullable: true })
  validFrom: Date | null;

  @Column({ name: 'valid_until', type: 'timestamptz', nullable: true })
  validUntil: Date | null;

  @Column({ name: 'created_by_user_id', type: 'varchar', length: 64, nullable: true })
  createdByUserId: string | null;

  @Column({ name: 'updated_by_user_id', type: 'varchar', length: 64, nullable: true })
  updatedByUserId: string | null;

  @Column({ name: 'activated_at', type: 'timestamptz', nullable: true })
  activatedAt: Date | null;

  @Column({ name: 'activated_by_user_id', type: 'varchar', length: 64, nullable: true })
  activatedByUserId: string | null;

  /** Verrou optimiste (incrémenté à chaque UPDATE/activation). */
  @Column({ name: 'version', type: 'int', default: 1 })
  version: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  // ── SOFT-DELETE (suppression LOGIQUE) : jamais de DELETE physique. ──
  // @DeleteDateColumn → TypeORM exclut automatiquement les lignes supprimées de tous les find()
  // (une config supprimée n'est donc jamais résolue pour un paiement ni listée hors corbeille).
  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt?: Date | null;

  @Column({ name: 'deleted_by_user_id', type: 'varchar', length: 64, nullable: true })
  deletedByUserId?: string | null;

  @Column({ name: 'deletion_reason', type: 'varchar', length: 500, nullable: true })
  deletionReason?: string | null;
}
