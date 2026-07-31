import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AppBaseEntity } from '../../../common/entities/base.entity';
import { FraudAlert } from './fraud-alert.entity';

/**
 * F1.2D — Événement du fil d'une alerte (commentaire + historique d'actions).
 * Sert d'historique visible dans le détail de l'alerte (création, commentaires,
 * changements de statut, assignation, résolution, rejet).
 */
@Entity({ name: 'fraud_alert_events', schema: 'mazadtn' })
@Index('idx_fraud_alert_events_alert', ['alertId'])
export class FraudAlertEvent extends AppBaseEntity {
  @Column({ name: 'alert_id', type: 'uuid' })
  alertId: string;

  @ManyToOne(() => FraudAlert, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'alert_id' })
  alert: FraudAlert;

  /** FraudEventType : created | comment | status | assign | resolve | dismiss */
  @Column({ name: 'event_type', type: 'varchar', length: 20 })
  eventType: string;

  @Column({ name: 'actor_id', type: 'uuid', nullable: true })
  actorId: string | null;

  @Column({ name: 'actor_role', type: 'varchar', length: 20, nullable: true })
  actorRole: string | null;

  @Column({ name: 'actor_name', type: 'varchar', length: 150, nullable: true })
  actorName: string | null;

  @Column({ name: 'body', type: 'text', nullable: true })
  body: string | null;

  @Column({ name: 'from_status', type: 'varchar', length: 20, nullable: true })
  fromStatus: string | null;

  @Column({ name: 'to_status', type: 'varchar', length: 20, nullable: true })
  toStatus: string | null;
}
