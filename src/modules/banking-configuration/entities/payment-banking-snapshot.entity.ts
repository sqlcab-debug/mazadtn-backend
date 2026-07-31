import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * BANKING CONFIGURATION CENTER — Snapshot IMMUABLE des coordonnées bancaires figées
 * au moment de la création de la demande de paiement (payment).
 *
 * Clé = payment_id (unique → 1 snapshot par payment). Créé UNE seule fois, dans la
 * transaction de création du payment (best-effort : n'annule jamais le payment).
 * JAMAIS mis à jour. Un changement futur de configuration bancaire n'a AUCUN effet
 * rétroactif : le gagnant conserve les coordonnées qui lui ont réellement été envoyées.
 */
@Entity({ name: 'payment_banking_snapshots', schema: 'mazadtn' })
@Index(['paymentId'], { unique: true })
@Index(['lotId'])
export class PaymentBankingSnapshot {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'payment_id', type: 'uuid' })
  paymentId: string;

  @Column({ name: 'settlement_id', type: 'varchar', length: 64, nullable: true })
  settlementId: string | null;

  @Column({ name: 'lot_id', type: 'varchar', length: 64, nullable: true })
  lotId: string | null;

  @Column({ name: 'banking_configuration_id', type: 'uuid' })
  bankingConfigurationId: string;

  @Column({ name: 'banking_configuration_version', type: 'int' })
  bankingConfigurationVersion: number;

  @Column({ name: 'beneficiary_name', type: 'varchar', length: 200 })
  beneficiaryName: string;

  @Column({ name: 'bank_name', type: 'varchar', length: 200 })
  bankName: string;

  @Column({ name: 'bank_branch', type: 'varchar', length: 200, nullable: true })
  bankBranch: string | null;

  @Column({ name: 'iban', type: 'varchar', length: 60 })
  iban: string;

  @Column({ name: 'bic_swift', type: 'varchar', length: 20, nullable: true })
  bicSwift: string | null;

  @Column({ name: 'bank_address', type: 'varchar', length: 300, nullable: true })
  bankAddress: string | null;

  @Column({ name: 'country_code', type: 'varchar', length: 2, nullable: true })
  countryCode: string | null;

  @Column({ name: 'currency_code', type: 'varchar', length: 3, nullable: true })
  currencyCode: string | null;

  @Column({ name: 'account_reference', type: 'varchar', length: 120 })
  accountReference: string;

  @Column({ name: 'accounting_email', type: 'varchar', length: 200, nullable: true })
  accountingEmail: string | null;

  @Column({ name: 'accounting_phone', type: 'varchar', length: 60, nullable: true })
  accountingPhone: string | null;

  @Column({ name: 'payment_deadline_hours', type: 'int', nullable: true })
  paymentDeadlineHours: number | null;

  @Column({ name: 'payment_due_at', type: 'timestamptz', nullable: true })
  paymentDueAt: Date | null;

  @Column({ name: 'payment_instructions', type: 'text', nullable: true })
  paymentInstructions: string | null;

  @Column({ name: 'proof_upload_instructions', type: 'text', nullable: true })
  proofUploadInstructions: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
