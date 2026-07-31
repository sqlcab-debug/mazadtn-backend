import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * F0.2 — Journal d'audit des Procès-Verbaux (append-only).
 *
 * Trace le cycle de vie documentaire des PV adossés au Financial Settlement :
 * génération, régénération, téléchargement, signature, archivage. Insert-only :
 * aucune UPDATE/DELETE exposée. Table additive (CREATE TABLE IF NOT EXISTS).
 */
export type PvAuditEvent =
  | 'generated'
  | 'regenerated'
  | 'downloaded'
  | 'signed'
  | 'archived';

@Entity({ name: 'pv_audit_trail', schema: 'mazadtn' })
@Index(['saleId'])
@Index(['settlementId'])
export class PvAuditTrail {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'document_number', type: 'varchar', length: 64, nullable: true })
  documentNumber: string | null;

  @Column({ name: 'sale_id', type: 'uuid', nullable: true })
  saleId: string | null;

  @Column({ name: 'lot_id', type: 'uuid', nullable: true })
  lotId: string | null;

  @Column({ name: 'settlement_id', type: 'uuid', nullable: true })
  settlementId: string | null;

  @Column({ name: 'event', type: 'varchar', length: 40 })
  event: PvAuditEvent;

  /** Hash documentaire SHA-256 calculé sur les données financières du settlement. */
  @Column({ name: 'pv_hash', type: 'char', length: 64, nullable: true })
  pvHash: string | null;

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
