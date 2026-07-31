import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * Once created, this record is IMMUTABLE.
 * Any attempt to update will throw ForbiddenException.
 */
@Entity({ name: 'lot_pricing_snapshots', schema: 'mazadtn' })
@Index(['lotId'], { unique: true })
export class LotPricingSnapshot {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'lot_id', type: 'int' })
  lotId: number;

  @Column({ name: 'pricing_rule_id', type: 'int', nullable: true })
  pricingRuleId: number | null;

  @Column({ name: 'buyer_rate', type: 'decimal', precision: 6, scale: 4 })
  buyerRate: number;

  @Column({ name: 'buyer_rate_min', type: 'decimal', precision: 6, scale: 4 })
  buyerRateMin: number;

  @Column({ name: 'buyer_rate_max', type: 'decimal', precision: 6, scale: 4 })
  buyerRateMax: number;

  @Column({ name: 'min_fee_buyer', type: 'decimal', precision: 12, scale: 3, default: 0 })
  minFeeBuyer: number;

  @Column({ name: 'max_fee_buyer', type: 'decimal', precision: 12, scale: 3, nullable: true })
  maxFeeBuyer: number | null;

  @Column({ name: 'seller_rate', type: 'decimal', precision: 6, scale: 4 })
  sellerRate: number;

  @Column({ name: 'seller_rate_min', type: 'decimal', precision: 6, scale: 4 })
  sellerRateMin: number;

  @Column({ name: 'seller_rate_max', type: 'decimal', precision: 6, scale: 4 })
  sellerRateMax: number;

  @Column({ name: 'min_fee_seller', type: 'decimal', precision: 12, scale: 3, default: 0 })
  minFeeSeller: number;

  @Column({ name: 'max_fee_seller', type: 'decimal', precision: 12, scale: 3, nullable: true })
  maxFeeSeller: number | null;

  @Column({ name: 'is_override', type: 'boolean', default: false })
  isOverride: boolean;

  @Column({ name: 'override_reason', type: 'varchar', nullable: true, length: 500 })
  overrideReason: string | null;

  @Column({ name: 'locked_by', type: 'varchar', nullable: true, length: 100 })
  lockedBy: string | null;

  @CreateDateColumn({ name: 'locked_at' })
  lockedAt: Date;
}
