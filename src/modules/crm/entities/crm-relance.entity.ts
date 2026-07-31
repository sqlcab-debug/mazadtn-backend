import { Column, Entity, Index } from 'typeorm';
import { AppBaseEntity } from '../../../common/entities/base.entity';
import { CrmRelancePriority, CrmRelanceStatus } from '../enums/crm.enums';

/**
 * CRM — relance (tâche de suivi commercial).
 * Rattachée à un profil CRM (FK interne, ON DELETE CASCADE).
 * Objet + date prévue + priorité + statut. CRUD + audit.
 */
@Entity({ name: 'crm_relances', schema: 'mazadtn' })
@Index('idx_crm_relances_profile', ['profileId'])
@Index('idx_crm_relances_status', ['status'])
@Index('idx_crm_relances_due', ['dueAt'])
export class CrmRelance extends AppBaseEntity {
  @Column({ name: 'profile_id', type: 'uuid' })
  profileId: string;

  @Column({ name: 'subject', type: 'varchar', length: 200 })
  subject: string;

  @Column({ name: 'due_at', type: 'timestamptz', nullable: true })
  dueAt: Date | null;

  @Column({ name: 'priority', type: 'varchar', length: 10, default: CrmRelancePriority.NORMAL })
  priority: CrmRelancePriority;

  @Column({ name: 'status', type: 'varchar', length: 15, default: CrmRelanceStatus.TODO })
  status: CrmRelanceStatus;

  @Column({ name: 'created_by_id', type: 'uuid', nullable: true })
  createdById: string | null;

  @Column({ name: 'created_by_name', type: 'varchar', length: 150, nullable: true })
  createdByName: string | null;
}
