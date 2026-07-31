import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * Sprint F0 — Piste d'audit immuable (insert-only) des règlements financiers.
 */
@Entity({ name: 'financial_settlement_audit', schema: 'mazadtn' })
@Index(['saleId'])
@Index(['lotId'])
export class FinancialSettlementAudit {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'event', type: 'varchar', length: 40 })
  event: string; // settlement_created | settlement_locked | settlement_cancelled

  @Column({ name: 'sale_id', type: 'uuid', nullable: true })
  saleId: string | null;

  @Column({ name: 'lot_id', type: 'uuid', nullable: true })
  lotId: string | null;

  @Column({ name: 'adjudication_price', type: 'decimal', precision: 18, scale: 3, nullable: true })
  adjudicationPrice: number | null;

  @Column({ name: 'platform_commission_ttc', type: 'decimal', precision: 18, scale: 3, nullable: true })
  platformCommissionTtc: number | null;

  @Column({ name: 'platform_commission_ht', type: 'decimal', precision: 18, scale: 3, nullable: true })
  platformCommissionHt: number | null;

  @Column({ name: 'platform_commission_vat', type: 'decimal', precision: 18, scale: 3, nullable: true })
  platformCommissionVat: number | null;

  @Column({ name: 'bailiff_commission_ttc', type: 'decimal', precision: 18, scale: 3, nullable: true })
  bailiffCommissionTtc: number | null;

  @Column({ name: 'bailiff_commission_ht', type: 'decimal', precision: 18, scale: 3, nullable: true })
  bailiffCommissionHt: number | null;

  @Column({ name: 'bailiff_commission_vat', type: 'decimal', precision: 18, scale: 3, nullable: true })
  bailiffCommissionVat: number | null;

  @Column({ name: 'seller_net_amount', type: 'decimal', precision: 18, scale: 3, nullable: true })
  sellerNetAmount: number | null;

  @Column({ name: 'performed_by', type: 'varchar', length: 120, nullable: true })
  performedBy: string | null;

  @Column({ name: 'source', type: 'varchar', length: 60, nullable: true })
  source: string | null;

  @Column({ name: 'flag_status', type: 'varchar', length: 20, nullable: true })
  flagStatus: string | null;

  @Column({ name: 'note', type: 'varchar', length: 300, nullable: true })
  note: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
