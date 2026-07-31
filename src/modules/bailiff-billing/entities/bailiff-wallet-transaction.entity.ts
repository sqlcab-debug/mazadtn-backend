import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Registre comptable append-only des mouvements de portefeuille huissier.
 * Aucune mise à jour ni suppression : chaque mouvement est une ligne immuable.
 */
@Entity({ name: 'bailiff_wallet_transactions', schema: 'mazadtn' })
@Index('idx_bailiff_wtx_wallet', ['walletId'])
@Index('idx_bailiff_wtx_bailiff', ['bailiffId'])
@Index('idx_bailiff_wtx_idem', ['idempotencyKey'], { unique: true })
export class BailiffWalletTransaction {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'wallet_id', type: 'uuid' })
  walletId!: string;

  @Column({ name: 'bailiff_id', type: 'uuid' })
  bailiffId!: string;

  @Column({ name: 'invoice_id', type: 'uuid', nullable: true })
  invoiceId!: string | null;

  @Column({ name: 'payment_id', type: 'uuid', nullable: true })
  paymentId!: string | null;

  @Column({ name: 'transaction_type', type: 'varchar', length: 40 })
  transactionType!: string;

  @Column({ name: 'amount', type: 'numeric', precision: 12, scale: 3, default: 0 })
  amount!: string;

  @Column({ name: 'balance_before', type: 'numeric', precision: 14, scale: 3, default: 0 })
  balanceBefore!: string;

  @Column({ name: 'balance_after', type: 'numeric', precision: 14, scale: 3, default: 0 })
  balanceAfter!: string;

  @Column({ name: 'description', type: 'text', nullable: true })
  description!: string | null;

  /** Empêche le double mouvement pour un même événement */
  @Column({ name: 'idempotency_key', type: 'varchar', length: 200, nullable: true })
  idempotencyKey!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
