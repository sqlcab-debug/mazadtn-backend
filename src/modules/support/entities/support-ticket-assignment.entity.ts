import { Column, Entity, Index, PrimaryGeneratedColumn, CreateDateColumn } from 'typeorm';

/**
 * Support-Assign — historique d'assignation d'un ticket (immuable, append-only logique).
 * 100 % ADDITIF : nouvelle table, FK interne vers support_tickets. Aucune table métier touchée.
 */
@Entity({ name: 'support_ticket_assignments', schema: 'mazadtn' })
@Index('idx_support_assignments_ticket', ['ticketId'])
@Index('idx_support_assignments_to', ['assignedTo'])
export class SupportTicketAssignment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'ticket_id', type: 'uuid' })
  ticketId: string;

  /** Assigné précédent (null si première assignation). */
  @Column({ name: 'assigned_from', type: 'uuid', nullable: true })
  assignedFrom: string | null;

  /** Nouvel assigné (null si désassignation). */
  @Column({ name: 'assigned_to', type: 'uuid', nullable: true })
  assignedTo: string | null;

  @Column({ name: 'assigned_role', type: 'varchar', length: 20, nullable: true })
  assignedRole: string | null;

  /** Auteur de l'action. */
  @Column({ name: 'assigned_by', type: 'uuid', nullable: true })
  assignedBy: string | null;

  @CreateDateColumn({ name: 'assigned_at', type: 'timestamp' })
  assignedAt: Date;

  @Column({ name: 'comment', type: 'text', nullable: true })
  comment: string | null;
}
