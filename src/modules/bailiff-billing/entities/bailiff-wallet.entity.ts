import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Portefeuille (wallet) d'un huissier — un seul par huissier.
 * Les soldes sont dérivés du registre append-only bailiff_wallet_transactions.
 */
@Entity({ name: 'bailiff_wallets', schema: 'mazadtn' })
@Index('idx_bailiff_wallets_bailiff', ['bailiffId'], { unique: true })
export class BailiffWallet {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'bailiff_id', type: 'uuid' })
  bailiffId!: string;

  @Column({ name: 'bailiff_office_id', type: 'uuid', nullable: true })
  bailiffOfficeId!: string | null;

  @Column({ name: 'currency', type: 'varchar', length: 10, default: 'TND' })
  currency!: string;

  @Column({ name: 'available_balance', type: 'numeric', precision: 14, scale: 3, default: 0 })
  availableBalance!: string;

  @Column({ name: 'pending_balance', type: 'numeric', precision: 14, scale: 3, default: 0 })
  pendingBalance!: string;

  @Column({ name: 'blocked_balance', type: 'numeric', precision: 14, scale: 3, default: 0 })
  blockedBalance!: string;

  @Column({ name: 'total_earned', type: 'numeric', precision: 14, scale: 3, default: 0 })
  totalEarned!: string;

  @Column({ name: 'total_paid_out', type: 'numeric', precision: 14, scale: 3, default: 0 })
  totalPaidOut!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
