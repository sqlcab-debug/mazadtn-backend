import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Représente une révision juridique d'une vente (workflow huissier).
 *
 * Workflow :
 *   pending     → vente flaggée pour révision (créé)
 *   assigned    → assigné à un huissier (POST /legal/sales/:id/assign)
 *   in_review   → huissier consulte / annote (transitoire)
 *   resubmitted → huissier renvoie au superviseur (POST /legal/sales/:id/resubmit)
 *   published   → superviseur publie (POST /legal/sales/:id/supervisor-publish)
 *   rejected    → annulé (force)
 */
@Entity({ name: 'legal_reviews', schema: 'mazadtn' })
@Index('idx_legal_reviews_status', ['status'])
@Index('idx_legal_reviews_sale', ['saleId'])
export class LegalReview {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'sale_id', type: 'uuid' })
  saleId!: string;

  @Column({ name: 'status', type: 'varchar', length: 40, default: 'pending' })
  status!: string;

  @Column({ name: 'bailiff_id', type: 'uuid', nullable: true })
  bailiffId!: string | null;

  @Column({ name: 'assigned_by', type: 'uuid', nullable: true })
  assignedBy!: string | null;

  @Column({ name: 'assigned_at', type: 'timestamptz', nullable: true })
  assignedAt!: Date | null;

  @Column({ name: 'resubmitted_at', type: 'timestamptz', nullable: true })
  resubmittedAt!: Date | null;

  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt!: Date | null;

  @Column({ name: 'rejected_at', type: 'timestamptz', nullable: true })
  rejectedAt!: Date | null;

  @Column({ name: 'rejected_by', type: 'uuid', nullable: true })
  rejectedBy!: string | null;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason!: string | null;

  @Column({ name: 'notes', type: 'text', nullable: true })
  notes!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
