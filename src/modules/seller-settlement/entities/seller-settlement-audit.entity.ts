import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * F0.3 — Journal d'audit de l'État de règlement vendeur (append-only).
 * Trace : création, signature, téléchargement, consultation, archivage.
 * Insert-only (aucune UPDATE/DELETE exposée). Table additive.
 */
export type SellerSettlementAuditEvent =
  | 'created'
  | 'signed'
  | 'downloaded'
  | 'viewed'
  | 'archived';

@Entity({ name: 'seller_settlement_audit', schema: 'mazadtn' })
@Index(['saleId'])
@Index(['documentId'])
export class SellerSettlementAudit {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'document_id', type: 'uuid', nullable: true })
  documentId: string | null;

  @Column({ name: 'sale_id', type: 'uuid', nullable: true })
  saleId: string | null;

  @Column({ name: 'seller_id', type: 'uuid', nullable: true })
  sellerId: string | null;

  @Column({ name: 'event', type: 'varchar', length: 40 })
  event: SellerSettlementAuditEvent;

  @Column({ name: 'document_hash', type: 'char', length: 64, nullable: true })
  documentHash: string | null;

  @Column({ name: 'performed_by', type: 'varchar', length: 120, nullable: true })
  performedBy: string | null;

  @Column({ name: 'performed_by_role', type: 'varchar', length: 64, nullable: true })
  performedByRole: string | null;

  @Column({ name: 'source', type: 'varchar', length: 60, nullable: true })
  source: string | null;

  @Column({ name: 'note', type: 'varchar', length: 300, nullable: true })
  note: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
