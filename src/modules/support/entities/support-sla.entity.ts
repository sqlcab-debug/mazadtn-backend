import { Column, Entity } from 'typeorm';
import { AppBaseEntity } from '../../../common/entities/base.entity';

/**
 * F1.4 EVOL 4 — Règle SLA par priorité (délais réponse/résolution en heures).
 * Table de référence (seed) lue pour calculer due_at d'un ticket. 100 % ADDITIF.
 */
@Entity({ name: 'support_sla', schema: 'mazadtn' })
export class SupportSla extends AppBaseEntity {
  /** critical | high | normal | low (clé SLA). */
  @Column({ name: 'priority', type: 'varchar', length: 20, unique: true })
  priority: string;

  @Column({ name: 'response_delay_hours', type: 'integer' })
  responseDelayHours: number;

  @Column({ name: 'resolution_delay_hours', type: 'integer' })
  resolutionDelayHours: number;
}
