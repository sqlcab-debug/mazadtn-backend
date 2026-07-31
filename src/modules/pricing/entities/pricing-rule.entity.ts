import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'pricing_rules', schema: 'mazadtn' })
export class PricingRule {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'label', type: 'varchar', length: 120 })
  label: string;

  /**
   * LEGACY — entier historique. N'référence PLUS rien : `mazadtn.categories` a une
   * PK `uuid`. Conservé pour l'historique/audit, NE PAS l'utiliser pour résoudre.
   */
  @Column({ name: 'category_id', nullable: true, type: 'int' })
  categoryId: number | null;

  /**
   * SOURCE DE VÉRITÉ — catégorie réellement rattachée (chemin « DIRECT » du résolveur).
   * La colonne existait en base mais n'était pas mappée : l'admin ne pouvait donc
   * afficher que `categoryId` (entier mort). Mapping additif, lecture seule.
   */
  @Column({ name: 'category_uuid', nullable: true, type: 'uuid' })
  categoryUuid: string | null;

  // Buyer rates (stored as decimal, e.g. 0.12 = 12%)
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

  // Seller rates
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

  @Column({ name: 'is_default', type: 'boolean', default: false })
  isDefault: boolean;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @Column({ name: 'created_by', type: 'varchar', nullable: true, length: 100 })
  createdBy: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
