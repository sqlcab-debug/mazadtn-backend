import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

export type SaleType = 'VOLUNTARY' | 'BAILIFF_CREATED' | 'ADMIN' | 'SUPERVISOR';
export type BailiffCommissionType = 'NONE' | 'FIXED_TTC' | 'PERCENT_TTC';
export type SettlementStatus = 'DRAFT' | 'LOCKED' | 'CANCELLED';

/**
 * Sprint F0 — Règlement financier d'un lot vendu (modèle TTC).
 *
 * Un settlement par lot vendu (unicité sur lot_id). IMMUABLE après LOCKED :
 * aucun recalcul. Le futur module Facturation LIT cette table sans recalculer.
 * Commissions TTC déduites du prix adjugé ; TVA extraite depuis le TTC.
 * Inerte si FINANCIAL_SETTLEMENT_ENGINE_ENABLED=false.
 */
@Entity({ name: 'financial_settlements', schema: 'mazadtn' })
@Index(['lotId'], { unique: true })
@Index(['saleId'])
export class FinancialSettlement {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'sale_id', type: 'uuid', nullable: true })
  saleId: string | null;

  @Column({ name: 'lot_id', type: 'uuid' })
  lotId: string;

  @Column({ name: 'sale_type', type: 'varchar', length: 20 })
  saleType: SaleType;

  @Column({ name: 'adjudication_price', type: 'decimal', precision: 18, scale: 3 })
  adjudicationPrice: number;

  /** L'acheteur paie UNIQUEMENT le prix adjugé (aucun supplément). */
  @Column({ name: 'buyer_paid_amount', type: 'decimal', precision: 18, scale: 3 })
  buyerPaidAmount: number;

  // ── Commission plateforme (TTC, déduite) ──
  @Column({ name: 'platform_commission_percent', type: 'decimal', precision: 6, scale: 3 })
  platformCommissionPercent: number;

  @Column({ name: 'platform_commission_ttc', type: 'decimal', precision: 18, scale: 3 })
  platformCommissionTtc: number;

  @Column({ name: 'platform_commission_ht', type: 'decimal', precision: 18, scale: 3 })
  platformCommissionHt: number;

  @Column({ name: 'platform_commission_vat', type: 'decimal', precision: 18, scale: 3 })
  platformCommissionVat: number;

  // ── Commission huissier (TTC, déduite) ──
  @Column({ name: 'bailiff_commission_type', type: 'varchar', length: 20, default: 'NONE' })
  bailiffCommissionType: BailiffCommissionType;

  @Column({ name: 'bailiff_commission_percent', type: 'decimal', precision: 6, scale: 3, nullable: true })
  bailiffCommissionPercent: number | null;

  @Column({ name: 'bailiff_commission_fixed_ttc', type: 'decimal', precision: 18, scale: 3, nullable: true })
  bailiffCommissionFixedTtc: number | null;

  @Column({ name: 'bailiff_commission_ttc', type: 'decimal', precision: 18, scale: 3, default: 0 })
  bailiffCommissionTtc: number;

  @Column({ name: 'bailiff_commission_ht', type: 'decimal', precision: 18, scale: 3, default: 0 })
  bailiffCommissionHt: number;

  @Column({ name: 'bailiff_commission_vat', type: 'decimal', precision: 18, scale: 3, default: 0 })
  bailiffCommissionVat: number;

  @Column({ name: 'seller_net_amount', type: 'decimal', precision: 18, scale: 3 })
  sellerNetAmount: number;

  @Column({ name: 'vat_rate', type: 'decimal', precision: 5, scale: 2, default: 19 })
  vatRate: number;

  @Column({ name: 'currency', type: 'varchar', length: 8, default: 'TND' })
  currency: string;

  @Column({ name: 'status', type: 'varchar', length: 12, default: 'DRAFT' })
  status: SettlementStatus;

  @Column({ name: 'locked_at', type: 'timestamp', nullable: true })
  lockedAt: Date | null;

  @Column({ name: 'created_by', type: 'varchar', length: 120, nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
