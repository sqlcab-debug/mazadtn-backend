import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * Sprint A — Piste d'audit immuable des commissions (insert-only).
 * Trace : règle utilisée, taux, utilisateur, date, vente, lot, montants.
 * Aucun update/delete — historique inaltérable.
 */
@Entity({ name: 'commission_audit_trail', schema: 'mazadtn' })
@Index(['saleId'])
@Index(['lotId'])
export class CommissionAuditTrail {
  @PrimaryGeneratedColumn()
  id: number;

  /** snapshot_created | closing_applied | snapshot_skipped */
  @Column({ name: 'event', type: 'varchar', length: 40 })
  event: string;

  @Column({ name: 'sale_id', type: 'uuid', nullable: true })
  saleId: string | null;

  @Column({ name: 'lot_id', type: 'uuid', nullable: true })
  lotId: string | null;

  @Column({ name: 'category_id', type: 'uuid', nullable: true })
  categoryId: string | null;

  @Column({ name: 'source_rule_id', type: 'int', nullable: true })
  sourceRuleId: number | null;

  @Column({ name: 'source_rule_label', type: 'varchar', length: 180, nullable: true })
  sourceRuleLabel: string | null;

  @Column({ name: 'buyer_rate', type: 'decimal', precision: 6, scale: 4, nullable: true })
  buyerRate: number | null;

  @Column({ name: 'seller_rate', type: 'decimal', precision: 6, scale: 4, nullable: true })
  sellerRate: number | null;

  @Column({ name: 'buyer_fee_amount', type: 'decimal', precision: 14, scale: 3, nullable: true })
  buyerFeeAmount: number | null;

  @Column({ name: 'seller_fee_amount', type: 'decimal', precision: 14, scale: 3, nullable: true })
  sellerFeeAmount: number | null;

  @Column({ name: 'platform_revenue', type: 'decimal', precision: 14, scale: 3, nullable: true })
  platformRevenue: number | null;

  @Column({ name: 'engine_version', type: 'varchar', length: 10, default: 'v2' })
  engineVersion: string;

  @Column({ name: 'performed_by', type: 'varchar', length: 120, nullable: true })
  performedBy: string | null;

  @Column({ name: 'note', type: 'varchar', length: 300, nullable: true })
  note: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
