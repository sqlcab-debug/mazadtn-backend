import { Column, Entity, Index } from 'typeorm';
import { AppBaseEntity } from '../../../common/entities/base.entity';
import { CrmNoteType } from '../enums/crm.enums';

/**
 * CRM — note d'interaction (historique chronologique).
 * Rattachée à un profil CRM (FK interne au module, ON DELETE CASCADE).
 * Auteur + date + heure (created_at) + type + commentaire. Audit à la création.
 */
@Entity({ name: 'crm_notes', schema: 'mazadtn' })
@Index('idx_crm_notes_profile', ['profileId'])
@Index('idx_crm_notes_created', ['createdAt'])
export class CrmNote extends AppBaseEntity {
  @Column({ name: 'profile_id', type: 'uuid' })
  profileId: string;

  @Column({ name: 'type', type: 'varchar', length: 30, default: CrmNoteType.AUTRE })
  type: CrmNoteType;

  @Column({ name: 'comment', type: 'text' })
  comment: string;

  @Column({ name: 'author_id', type: 'uuid', nullable: true })
  authorId: string | null;

  @Column({ name: 'author_name', type: 'varchar', length: 150, nullable: true })
  authorName: string | null;
}
