import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Représente une demande d'annulation (vente ou lot).
 * - Aucune donnée n'est supprimée physiquement : chaque demande est conservée
 *   indéfiniment dans cette table pour traçabilité juridique.
 * - L'index unique partiel `uniq_active_cancellation_per_entity` (cf migration)
 *   empêche d'avoir deux demandes actives concurrentes sur la même entité.
 */
@Entity({ name: 'cancellation_requests', schema: 'mazadtn' })
@Index('idx_cancellation_requests_status', ['status'])
@Index('idx_cancellation_requests_entity', ['entityType', 'entityId'])
export class CancellationRequest {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'entity_type', type: 'varchar', length: 20 })
  entityType!: 'SALE' | 'LOT';

  @Column({ name: 'entity_id', type: 'uuid' })
  entityId!: string;

  @Column({ name: 'sale_id', type: 'uuid', nullable: true })
  saleId!: string | null;

  @Column({ name: 'lot_id', type: 'uuid', nullable: true })
  lotId!: string | null;

  @Column({ name: 'requested_by_user_id', type: 'uuid' })
  requestedByUserId!: string;

  @Column({ name: 'requested_by_role', type: 'varchar', length: 30 })
  requestedByRole!: string;

  @Column({ name: 'reason', type: 'text' })
  reason!: string;

  @Column({ name: 'category', type: 'varchar', length: 30 })
  category!: string;

  @Column({ name: 'status', type: 'varchar', length: 40, default: 'REQUESTED' })
  status!: string;

  @Column({ name: 'requires_bailiff_approval', type: 'boolean', default: false })
  requiresBailiffApproval!: boolean;

  @Column({ name: 'bailiff_decision', type: 'varchar', length: 20, nullable: true })
  bailiffDecision!: string | null;

  @Column({ name: 'bailiff_decision_by', type: 'uuid', nullable: true })
  bailiffDecisionBy!: string | null;

  @Column({ name: 'bailiff_decision_at', type: 'timestamptz', nullable: true })
  bailiffDecisionAt!: Date | null;

  @Column({ name: 'bailiff_decision_reason', type: 'text', nullable: true })
  bailiffDecisionReason!: string | null;

  @Column({ name: 'approved_by_user_id', type: 'uuid', nullable: true })
  approvedByUserId!: string | null;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt!: Date | null;

  @Column({ name: 'rejected_by_user_id', type: 'uuid', nullable: true })
  rejectedByUserId!: string | null;

  @Column({ name: 'rejected_at', type: 'timestamptz', nullable: true })
  rejectedAt!: Date | null;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason!: string | null;

  @Column({ name: 'previous_status', type: 'varchar', length: 50, nullable: true })
  previousStatus!: string | null;

  @Column({ name: 'new_status', type: 'varchar', length: 50, nullable: true })
  newStatus!: string | null;

  @Column({ name: 'refund_required', type: 'boolean', default: false })
  refundRequired!: boolean;

  @Column({ name: 'refund_status', type: 'varchar', length: 30, default: 'NONE' })
  refundStatus!: string;

  @Column({ name: 'is_force_cancel', type: 'boolean', default: false })
  isForceCancel!: boolean;

  @Column({ name: 'force_cancel_justification', type: 'text', nullable: true })
  forceCancelJustification!: string | null;

  @Column({ name: 'snapshot_before', type: 'jsonb', nullable: true })
  snapshotBefore!: Record<string, any> | null;

  @Column({ name: 'snapshot_after', type: 'jsonb', nullable: true })
  snapshotAfter!: Record<string, any> | null;

  @Column({ name: 'integrity_hash', type: 'varchar', length: 64, nullable: true })
  integrityHash!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
