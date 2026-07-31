import { Column, Entity, Index } from 'typeorm';
import { AppBaseEntity } from '../../../common/entities/base.entity';

/**
 * F1.3 multi-espaces — Notification interne de support (RG-050).
 *
 * Notification in-app destinée à un utilisateur (le canal interne est obligatoire ;
 * email/sms sont optionnels et gérés via les services existants). 100 % ADDITIF.
 */
@Entity({ name: 'support_notifications', schema: 'mazadtn' })
@Index('idx_support_notif_user', ['userId'])
@Index('idx_support_notif_unread', ['userId', 'isRead'])
export class SupportNotification extends AppBaseEntity {
  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ name: 'ticket_id', type: 'uuid', nullable: true })
  ticketId: string | null;

  /** Déclencheur : ticket_created / message_added / assigned / status_changed / closed / reopened / document_requested / escalated */
  @Column({ name: 'event_type', type: 'varchar', length: 30 })
  eventType: string;

  @Column({ name: 'title', type: 'varchar', length: 200 })
  title: string;

  @Column({ name: 'body', type: 'text', nullable: true })
  body: string | null;

  @Column({ name: 'is_read', type: 'boolean', default: false })
  isRead: boolean;
}
