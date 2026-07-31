import { Column, Entity, Index, ManyToOne, JoinColumn } from 'typeorm';
import { AppBaseEntity } from '../../../common/entities/base.entity';
import { SupportTicket } from './support-ticket.entity';

/**
 * F1.3 — Message d'un fil de ticket de support.
 *
 * `isInternal = true` → note interne opérateur, JAMAIS exposée au demandeur.
 */
@Entity({ name: 'support_ticket_messages', schema: 'mazadtn' })
@Index('idx_support_messages_ticket', ['ticketId'])
export class SupportTicketMessage extends AppBaseEntity {
  @Column({ name: 'ticket_id', type: 'uuid' })
  ticketId: string;

  @ManyToOne(() => SupportTicket, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'ticket_id' })
  ticket: SupportTicket;

  @Column({ name: 'author_id', type: 'uuid', nullable: true })
  authorId: string | null;

  @Column({ name: 'author_role', type: 'varchar', length: 20 })
  authorRole: string;

  @Column({ name: 'author_name', type: 'varchar', length: 150, nullable: true })
  authorName: string | null;

  @Column({ name: 'body', type: 'text' })
  body: string;

  /** Note interne (opérateur uniquement) si true. Conservé (Inc 1). */
  @Column({ name: 'is_internal', type: 'boolean', default: false })
  isInternal: boolean;

  /** Type de message (SupportMessageType — RG-030). public/internal_note/system/official_bailiff. */
  @Column({ name: 'message_type', type: 'varchar', length: 20, default: 'public' })
  messageType: string;

  /** F1.4 EVOL 2 — Matricule huissier (carte / office) si réponse officielle. */
  @Column({ name: 'author_matricule', type: 'varchar', length: 100, nullable: true })
  authorMatricule: string | null;
}
