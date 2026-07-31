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
 * Paiement / règlement rattaché à une facture huissier.
 * Un reversement se fait via statut REVERSED (jamais de suppression physique).
 */
@Entity({ name: 'bailiff_payments', schema: 'mazadtn' })
@Index('idx_bailiff_payments_invoice', ['invoiceId'])
@Index('idx_bailiff_payments_bailiff', ['bailiffId'])
@Index('idx_bailiff_payments_status', ['status'])
export class BailiffPayment {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'invoice_id', type: 'uuid' })
  invoiceId!: string;

  @Column({ name: 'bailiff_id', type: 'uuid' })
  bailiffId!: string;

  @Column({ name: 'amount', type: 'numeric', precision: 12, scale: 3, default: 0 })
  amount!: string;

  @Column({ name: 'currency', type: 'varchar', length: 10, default: 'TND' })
  currency!: string;

  @Column({ name: 'payment_method', type: 'varchar', length: 40 })
  paymentMethod!: string;

  @Column({ name: 'payment_reference', type: 'varchar', length: 160, nullable: true })
  paymentReference!: string | null;

  @Column({ name: 'status', type: 'varchar', length: 20, default: 'RECORDED' })
  status!: string;

  @Column({ name: 'recorded_by', type: 'uuid', nullable: true })
  recordedBy!: string | null;

  @Column({ name: 'payment_date', type: 'timestamptz', nullable: true })
  paymentDate!: Date | null;

  @Column({ name: 'metadata', type: 'jsonb', nullable: true })
  metadata!: Record<string, any> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt!: Date | null;
}
