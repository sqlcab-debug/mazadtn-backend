import { Column, Entity, ManyToOne, JoinColumn } from 'typeorm';
import { AppBaseEntity } from '../../../common/entities/base.entity';
import { User } from '../../users/entities/user.entity';

@Entity({ name: 'user_alerts', schema: 'mazadtn' })
export class UserAlert extends AppBaseEntity {
  @Column({ name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column('text', { array: true, name: 'category_ids', default: [] })
  categoryIds: string[];

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @Column({ name: 'frequency', default: 'daily', length: 20 })
  frequency: string;

  @Column({ name: 'last_sent_at', nullable: true, type: 'timestamp with time zone' })
  lastSentAt: Date | null;

  @Column({ name: 'label', nullable: true, type: 'varchar', length: 100 })
  label: string | null;

  // Mot-clé optionnel : si renseigné, l'alerte ne notifie que les lots dont le
  // TITRE contient ce mot (ILIKE), en plus du filtre par catégories.
  @Column({ name: 'keyword', nullable: true, type: 'varchar', length: 120 })
  keyword: string | null;
}
