import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * F0.3 — État de règlement vendeur (Seller Settlement Statement).
 *
 * Document officiel produit EXCLUSIVEMENT à partir de financial_settlements
 * (copie fidèle, AUCUN recalcul). Table additive (CREATE TABLE IF NOT EXISTS).
 *
 * - settlement_hash : empreinte des settlements SOURCES (provenance) — stable.
 * - document_hash   : seller_settlement_hash = SHA256(sale_id, seller_id, totaux, generated_at).
 */
export type SellerSettlementStatus = 'DRAFT' | 'GENERATED' | 'SIGNED' | 'ARCHIVED';
export type SellerSettlementLanguage = 'fr' | 'ar' | 'bilingual';

@Entity({ name: 'seller_settlement_documents', schema: 'mazadtn' })
@Index(['saleId'])
@Index(['sellerId'])
export class SellerSettlementDocument {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'sale_id', type: 'uuid' })
  saleId: string;

  @Column({ name: 'seller_id', type: 'uuid', nullable: true })
  sellerId: string | null;

  /** Empreinte des settlements sources (provenance, indépendante de la date). */
  @Column({ name: 'settlement_hash', type: 'char', length: 64, nullable: true })
  settlementHash: string | null;

  /** seller_settlement_hash — empreinte documentaire (totaux + sale/seller + date). */
  @Column({ name: 'document_hash', type: 'char', length: 64, nullable: true })
  documentHash: string | null;

  /** ID de la signature Ed25519 (legal_signatures) si signé. */
  @Column({ name: 'signature_id', type: 'uuid', nullable: true })
  signatureId: string | null;

  @Column({ name: 'language', type: 'varchar', length: 12, default: 'bilingual' })
  language: SellerSettlementLanguage;

  /** Clé/URL S3 du PDF (null tant que non généré/archivé). */
  @Column({ name: 'document_url', type: 'varchar', length: 1024, nullable: true })
  documentUrl: string | null;

  @Column({ name: 'status', type: 'varchar', length: 16, default: 'GENERATED' })
  status: SellerSettlementStatus;

  /** Snapshot JSONB de l'état (détails par lot + totaux) — copie figée. */
  @Column({ name: 'payload', type: 'jsonb', nullable: true })
  payload: Record<string, any> | null;

  @Column({ name: 'generated_at', type: 'timestamptz', nullable: true })
  generatedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
