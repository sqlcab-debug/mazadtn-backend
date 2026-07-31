import { Column, Entity, Index } from 'typeorm';
import { AppBaseEntity } from '../../../common/entities/base.entity';

/**
 * F1.3 — Ticket de support interne.
 *
 * Créé par un demandeur (huissier / superviseur) ou par un opérateur pour le
 * compte d'un demandeur (canal téléphone/email — phase de lancement manuelle).
 * Traité par les opérateurs EXPLOITATION (admin / super_admin).
 *
 * 100 % ADDITIF : nouvelle table `mazadtn.support_tickets`. Ne touche aucune
 * table métier existante (ventes, lots, paiements, settlements, PV).
 */
@Entity({ name: 'support_tickets', schema: 'mazadtn' })
@Index('idx_support_tickets_status', ['status'])
@Index('idx_support_tickets_requester', ['requesterId'])
@Index('idx_support_tickets_assigned', ['assignedToId'])
export class SupportTicket extends AppBaseEntity {
  /** Référence lisible (ex. SUP-260613-4F2A). Unique. */
  @Column({ name: 'ticket_number', type: 'varchar', length: 30, unique: true })
  ticketNumber: string;

  @Column({ name: 'subject', type: 'varchar', length: 200 })
  subject: string;

  @Column({ name: 'description', type: 'text' })
  description: string;

  /** Catégorie fonctionnelle (SupportCategory) — conservée (Inc 1). */
  @Column({ name: 'category', type: 'varchar', length: 40, default: 'other' })
  category: string;

  /** Type métier multi-espaces (SupportType — RG-002). ADDITIF. */
  @Column({ name: 'type', type: 'varchar', length: 40, default: 'autre' })
  type: string;

  /** Priorité (SupportPriority). */
  @Column({ name: 'priority', type: 'varchar', length: 20, default: 'normal' })
  priority: string;

  /** Statut du cycle de vie (SupportStatus). */
  @Column({ name: 'status', type: 'varchar', length: 30, default: 'open' })
  status: string;

  /** Id du demandeur (null si saisi par un opérateur pour le compte d'un tiers). */
  @Column({ name: 'requester_id', type: 'uuid', nullable: true })
  requesterId: string | null;

  /** Rôle du demandeur (bailiff / supervisor). */
  @Column({ name: 'requester_role', type: 'varchar', length: 20 })
  requesterRole: string;

  @Column({ name: 'requester_name', type: 'varchar', length: 150, nullable: true })
  requesterName: string | null;

  @Column({ name: 'requester_email', type: 'varchar', length: 190, nullable: true })
  requesterEmail: string | null;

  /** Opérateur en charge (assignation). */
  @Column({ name: 'assigned_to_id', type: 'uuid', nullable: true })
  assignedToId: string | null;

  @Column({ name: 'assigned_to_name', type: 'varchar', length: 150, nullable: true })
  assignedToName: string | null;

  /** Rôle de l'assigné (RG-001 assigned_role). ADDITIF. */
  @Column({ name: 'assigned_role', type: 'varchar', length: 20, nullable: true })
  assignedRole: string | null;

  /** Auteur de la dernière (ré)assignation. ADDITIF (Support-Assign). */
  @Column({ name: 'assigned_by_user_id', type: 'uuid', nullable: true })
  assignedByUserId: string | null;

  /** Date de la dernière (ré)assignation. ADDITIF (Support-Assign). */
  @Column({ name: 'assigned_at', type: 'timestamptz', nullable: true })
  assignedAt: Date | null;

  /** Liens optionnels (jamais de FK dure → aucune contrainte sur le métier). */
  @Column({ name: 'related_sale_id', type: 'uuid', nullable: true })
  relatedSaleId: string | null;

  @Column({ name: 'related_lot_id', type: 'uuid', nullable: true })
  relatedLotId: string | null;

  /** Liens métier supplémentaires (RG-060). ADDITIF — uuid simples. */
  @Column({ name: 'payment_id', type: 'uuid', nullable: true })
  paymentId: string | null;

  @Column({ name: 'legal_document_id', type: 'uuid', nullable: true })
  legalDocumentId: string | null;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  // ── F1.4 EVOL 4 — SLA (ADDITIF) ──
  /** Échéance de résolution calculée (priorité × SLA). */
  @Column({ name: 'due_at', type: 'timestamptz', nullable: true })
  dueAt: Date | null;

  /** Première réponse opérateur/huissier. */
  @Column({ name: 'first_response_at', type: 'timestamptz', nullable: true })
  firstResponseAt: Date | null;

  /** Horodatage de dépassement SLA constaté. */
  @Column({ name: 'breached_at', type: 'timestamptz', nullable: true })
  breachedAt: Date | null;
}
