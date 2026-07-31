import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Facture huissier.
 *
 * Cycle de vie : DRAFT → ISSUED → PAID / PARTIALLY_PAID / OVERDUE / CANCELLED.
 * Annulation = passage au statut CANCELLED (jamais de suppression physique).
 * Idempotence : index unique sur idempotency_key (sale_id|invoice_type|bailiff_id)
 * pour empêcher la double facturation d'un même événement.
 *
 * NB: pas de FK TypeORM vers sales/lots (couplage souple, cf. patterns existants).
 * Le schéma est créé via MigrationsService (synchronize=false en prod).
 */
@Entity({ name: 'bailiff_invoices', schema: 'mazadtn' })
@Index('idx_bailiff_invoices_bailiff', ['bailiffId'])
@Index('idx_bailiff_invoices_office', ['bailiffOfficeId'])
@Index('idx_bailiff_invoices_sale', ['saleId'])
@Index('idx_bailiff_invoices_status', ['status'])
@Index('idx_bailiff_invoices_type', ['invoiceType'])
export class BailiffInvoice {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'invoice_number', type: 'varchar', length: 40, unique: true })
  invoiceNumber!: string;

  @Column({ name: 'invoice_type', type: 'varchar', length: 40 })
  invoiceType!: string;

  @Column({ name: 'status', type: 'varchar', length: 20, default: 'DRAFT' })
  status!: string;

  @Column({ name: 'sale_id', type: 'uuid', nullable: true })
  saleId!: string | null;

  @Column({ name: 'lot_id', type: 'uuid', nullable: true })
  lotId!: string | null;

  @Column({ name: 'pv_id', type: 'uuid', nullable: true })
  pvId!: string | null;

  @Column({ name: 'bailiff_id', type: 'uuid' })
  bailiffId!: string;

  @Column({ name: 'bailiff_office_id', type: 'uuid', nullable: true })
  bailiffOfficeId!: string | null;

  @Column({ name: 'fee_rule_id', type: 'uuid', nullable: true })
  feeRuleId!: string | null;

  @Column({ name: 'currency', type: 'varchar', length: 10, default: 'TND' })
  currency!: string;

  @Column({ name: 'base_amount', type: 'numeric', precision: 12, scale: 3, default: 0 })
  baseAmount!: string;

  @Column({ name: 'fee_percent', type: 'numeric', precision: 5, scale: 2, default: 0 })
  feePercent!: string;

  @Column({ name: 'subtotal_amount', type: 'numeric', precision: 12, scale: 3, default: 0 })
  subtotalAmount!: string;

  @Column({ name: 'tax_rate', type: 'numeric', precision: 5, scale: 2, default: 0 })
  taxRate!: string;

  @Column({ name: 'tax_amount', type: 'numeric', precision: 12, scale: 3, default: 0 })
  taxAmount!: string;

  @Column({ name: 'total_amount', type: 'numeric', precision: 12, scale: 3, default: 0 })
  totalAmount!: string;

  @Column({ name: 'mazadtn_commission_amount', type: 'numeric', precision: 12, scale: 3, default: 0 })
  mazadtnCommissionAmount!: string;

  @Column({ name: 'bailiff_net_amount', type: 'numeric', precision: 12, scale: 3, default: 0 })
  bailiffNetAmount!: string;

  /** Clé d'idempotence: empêche la double facturation d'un même événement */
  @Column({ name: 'idempotency_key', type: 'varchar', length: 200, nullable: true })
  idempotencyKey!: string | null;

  @Column({ name: 'pdf_s3_key', type: 'text', nullable: true })
  pdfS3Key!: string | null;

  @Column({ name: 'pdf_sha256', type: 'varchar', length: 64, nullable: true })
  pdfSha256!: string | null;

  @Column({ name: 'audit_log_id', type: 'uuid', nullable: true })
  auditLogId!: string | null;

  @Column({ name: 'current_hash', type: 'varchar', length: 64, nullable: true })
  currentHash!: string | null;

  @Column({ name: 'previous_hash', type: 'varchar', length: 64, nullable: true })
  previousHash!: string | null;

  @Column({ name: 'metadata', type: 'jsonb', nullable: true })
  metadata!: Record<string, any> | null;

  @Column({ name: 'issued_at', type: 'timestamptz', nullable: true })
  issuedAt!: Date | null;

  @Column({ name: 'due_at', type: 'timestamptz', nullable: true })
  dueAt!: Date | null;

  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true })
  paidAt!: Date | null;

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt!: Date | null;

  @Column({ name: 'cancellation_reason', type: 'text', nullable: true })
  cancellationReason!: string | null;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  /** Soft-delete (PHASE 3E) — non utilisé fonctionnellement (annulation = statut) */
  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt!: Date | null;
}
