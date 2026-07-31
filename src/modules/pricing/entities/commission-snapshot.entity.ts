import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * Sprint A — Table V2 OFFICIELLE des snapshots de commission (UUID).
 *
 * Dédiée aux lots/ventes UUID réels (≠ lot_pricing_snapshots dont lot_id est
 * un int hérité, laissée intacte). IMMUABLE : créée une fois à la publication,
 * jamais modifiée (unicité DB sur lot_id + le moteur refuse de recréer).
 * Inerte tant que COMMISSION_ENGINE_V2_ENABLED=false.
 *
 * Schéma figé avec l'utilisateur (Sprint A).
 */
@Entity({ name: 'commission_snapshots', schema: 'mazadtn' })
@Index(['lotId'], { unique: true })
@Index(['saleId'])
export class CommissionSnapshot {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'sale_id', type: 'uuid', nullable: true })
  saleId: string | null;

  @Column({ name: 'lot_id', type: 'uuid' })
  lotId: string;

  @Column({ name: 'category_id', type: 'uuid', nullable: true })
  categoryId: string | null;

  @Column({ name: 'category_label', type: 'varchar', length: 180, nullable: true })
  categoryLabel: string | null;

  // pricing_rules.id est un INT (serial) → INT selon le type réel.
  @Column({ name: 'pricing_rule_id', type: 'int', nullable: true })
  pricingRuleId: number | null;

  @Column({ name: 'pricing_rule_label', type: 'varchar', length: 180, nullable: true })
  pricingRuleLabel: string | null;

  // Taux figés (fractions) — nécessaires au calcul de clôture (floors/caps).
  @Column({ name: 'buyer_rate', type: 'decimal', precision: 6, scale: 4 })
  buyerRate: number;

  @Column({ name: 'seller_rate', type: 'decimal', precision: 6, scale: 4 })
  sellerRate: number;

  // Taux figés en pourcentage (source officielle).
  @Column({ name: 'buyer_fee_percent', type: 'decimal', precision: 8, scale: 4 })
  buyerFeePercent: number;

  @Column({ name: 'seller_fee_percent', type: 'decimal', precision: 8, scale: 4 })
  sellerFeePercent: number;

  // Montants — null à la publication (le prix d'adjudication n'est connu qu'à la clôture).
  @Column({ name: 'buyer_fee_amount', type: 'decimal', precision: 14, scale: 3, nullable: true })
  buyerFeeAmount: number | null;

  @Column({ name: 'seller_fee_amount', type: 'decimal', precision: 14, scale: 3, nullable: true })
  sellerFeeAmount: number | null;

  @Column({ name: 'platform_revenue_amount', type: 'decimal', precision: 14, scale: 3, nullable: true })
  platformRevenueAmount: number | null;

  // Planchers / plafonds figés (nécessaires au calcul de clôture).
  @Column({ name: 'min_fee_buyer', type: 'decimal', precision: 12, scale: 3, default: 0 })
  minFeeBuyer: number;

  @Column({ name: 'max_fee_buyer', type: 'decimal', precision: 12, scale: 3, nullable: true })
  maxFeeBuyer: number | null;

  @Column({ name: 'min_fee_seller', type: 'decimal', precision: 12, scale: 3, default: 0 })
  minFeeSeller: number;

  @Column({ name: 'max_fee_seller', type: 'decimal', precision: 12, scale: 3, nullable: true })
  maxFeeSeller: number | null;

  @Column({ name: 'vat_applicable', type: 'boolean', default: false })
  vatApplicable: boolean;

  @Column({ name: 'is_override', type: 'boolean', default: false })
  isOverride: boolean;

  @Column({ name: 'currency', type: 'varchar', length: 8, default: 'TND' })
  currency: string;

  /** Origine du snapshot : ex. 'commission_engine_v2' / rôle de publication. */
  @Column({ name: 'source', type: 'varchar', length: 40, nullable: true })
  source: string | null;

  @Column({ name: 'locked_by', type: 'varchar', length: 120, nullable: true })
  lockedBy: string | null;

  @CreateDateColumn({ name: 'locked_at' })
  lockedAt: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
