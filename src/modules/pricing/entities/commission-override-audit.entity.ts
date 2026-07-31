import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * Sprint A — PHASE 5 : audit des overrides de commission.
 * Append-only (insert-only). Un override n'est autorisé qu'à l'ADMIN, avec
 * justification obligatoire et dans les bornes de la règle. Inaltérable.
 */
@Entity({ name: 'commission_override_audit', schema: 'mazadtn' })
@Index(['saleId'])
@Index(['lotId'])
export class CommissionOverrideAudit {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'sale_id', type: 'uuid', nullable: true })
  saleId: string | null;

  @Column({ name: 'lot_id', type: 'uuid', nullable: true })
  lotId: string | null;

  @Column({ name: 'category_id', type: 'uuid', nullable: true })
  categoryId: string | null;

  @Column({ name: 'pricing_rule_id', type: 'int', nullable: true })
  pricingRuleId: number | null;

  @Column({ name: 'pricing_rule_label', type: 'varchar', length: 180, nullable: true })
  pricingRuleLabel: string | null;

  @Column({ name: 'original_buyer_rate', type: 'decimal', precision: 6, scale: 4, nullable: true })
  originalBuyerRate: number | null;

  @Column({ name: 'original_seller_rate', type: 'decimal', precision: 6, scale: 4, nullable: true })
  originalSellerRate: number | null;

  @Column({ name: 'override_buyer_rate', type: 'decimal', precision: 6, scale: 4, nullable: true })
  overrideBuyerRate: number | null;

  @Column({ name: 'override_seller_rate', type: 'decimal', precision: 6, scale: 4, nullable: true })
  overrideSellerRate: number | null;

  @Column({ name: 'reason', type: 'varchar', length: 500 })
  reason: string;

  @Column({ name: 'performed_by', type: 'varchar', length: 120, nullable: true })
  performedBy: string | null;

  @Column({ name: 'performed_by_role', type: 'varchar', length: 40, nullable: true })
  performedByRole: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
