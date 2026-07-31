import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/** Type de commission huissier. */
export type BailiffCommissionType = 'NONE' | 'FIXED_TTC' | 'PERCENT_TTC';

/**
 * Sprint F0 — Conditions financières d'une vente (saisies à la création,
 * figées à la publication). Une ligne par vente. Additif, inerte si flag OFF.
 */
@Entity({ name: 'sale_financial_terms', schema: 'mazadtn' })
@Index(['saleId'], { unique: true })
export class SaleFinancialTerms {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'sale_id', type: 'uuid' })
  saleId: string;

  /** Commission plateforme MazadTN en % TTC (défaut 5). */
  @Column({ name: 'platform_commission_percent', type: 'decimal', precision: 6, scale: 3, default: 5 })
  platformCommissionPercent: number;

  @Column({ name: 'bailiff_commission_type', type: 'varchar', length: 20, default: 'NONE' })
  bailiffCommissionType: BailiffCommissionType;

  @Column({ name: 'bailiff_commission_percent', type: 'decimal', precision: 6, scale: 3, nullable: true })
  bailiffCommissionPercent: number | null;

  @Column({ name: 'bailiff_commission_fixed_ttc', type: 'decimal', precision: 18, scale: 3, nullable: true })
  bailiffCommissionFixedTtc: number | null;

  @Column({ name: 'vat_rate', type: 'decimal', precision: 5, scale: 2, default: 19 })
  vatRate: number;

  @Column({ name: 'locked_at', type: 'timestamp', nullable: true })
  lockedAt: Date | null;

  @Column({ name: 'created_by', type: 'varchar', length: 120, nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
