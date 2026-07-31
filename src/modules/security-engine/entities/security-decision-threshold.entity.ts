import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * SPRINT 2 — Seuil de décision. Table additive `mazadtn.security_decision_thresholds`.
 * Tous seedés enforcement_enabled=false, monitor_only=true. Une ligne par `decision` (UNIQUE).
 */
@Entity({ name: 'security_decision_thresholds', schema: 'mazadtn' })
export class SecurityDecisionThreshold {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'decision', type: 'varchar', length: 40 })
  decision: string;

  @Column({ name: 'min_score', type: 'int' })
  minScore: number;

  @Column({ name: 'max_score', type: 'int', nullable: true })
  maxScore: number | null;

  @Column({ name: 'enabled', type: 'boolean', default: true })
  enabled: boolean;

  @Column({ name: 'enforcement_enabled', type: 'boolean', default: false })
  enforcementEnabled: boolean;

  @Column({ name: 'monitor_only', type: 'boolean', default: true })
  monitorOnly: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
