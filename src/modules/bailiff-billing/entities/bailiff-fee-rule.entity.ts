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
 * Barème d'honoraires huissier.
 *
 * Résolution par priorité : spécifique huissier > spécifique bureau > global.
 * Historique : une modification crée une NOUVELLE ligne (effective_from) et
 * clôt l'ancienne (effective_to), jamais d'UPDATE destructif.
 */
@Entity({ name: 'bailiff_fee_rules', schema: 'mazadtn' })
@Index('idx_bailiff_fee_rules_type', ['serviceType'])
@Index('idx_bailiff_fee_rules_bailiff', ['bailiffId'])
@Index('idx_bailiff_fee_rules_lookup', ['serviceType', 'bailiffId', 'effectiveFrom'])
export class BailiffFeeRule {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** NULL = barème global ; non-NULL = spécifique à un huissier */
  @Column({ name: 'bailiff_id', type: 'uuid', nullable: true })
  bailiffId!: string | null;

  @Column({ name: 'bailiff_office_id', type: 'uuid', nullable: true })
  bailiffOfficeId!: string | null;

  /** Correspond à un BailiffInvoiceType */
  @Column({ name: 'service_type', type: 'varchar', length: 40 })
  serviceType!: string;

  @Column({ name: 'pricing_mode', type: 'varchar', length: 30, default: 'FIXED' })
  pricingMode!: string;

  @Column({ name: 'fixed_amount', type: 'numeric', precision: 12, scale: 3, nullable: true })
  fixedAmount!: string | null;

  @Column({ name: 'percentage_rate', type: 'numeric', precision: 5, scale: 2, nullable: true })
  percentageRate!: string | null;

  @Column({ name: 'tax_rate', type: 'numeric', precision: 5, scale: 2, default: 19 })
  taxRate!: string;

  @Column({ name: 'min_amount', type: 'numeric', precision: 12, scale: 3, nullable: true })
  minAmount!: string | null;

  @Column({ name: 'max_amount', type: 'numeric', precision: 12, scale: 3, nullable: true })
  maxAmount!: string | null;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @Column({ name: 'effective_from', type: 'timestamptz', default: () => 'NOW()' })
  effectiveFrom!: Date;

  @Column({ name: 'effective_to', type: 'timestamptz', nullable: true })
  effectiveTo!: Date | null;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt!: Date | null;
}
