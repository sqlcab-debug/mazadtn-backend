import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * SPRINT 2 — Règle de risk scoring configurable.
 * Table additive `mazadtn.security_risk_rules`. Toutes seedées en monitor_only=true.
 */
@Entity({ name: 'security_risk_rules', schema: 'mazadtn' })
export class SecurityRiskRule {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'code', type: 'varchar', length: 80, unique: true })
  code: string;

  @Column({ name: 'label', type: 'varchar', length: 160 })
  label: string;

  @Column({ name: 'description', type: 'text', nullable: true })
  description: string | null;

  @Column({ name: 'category', type: 'varchar', length: 40 })
  category: string;

  @Column({ name: 'score_value', type: 'int' })
  scoreValue: number;

  @Column({ name: 'enabled', type: 'boolean', default: true })
  enabled: boolean;

  @Column({ name: 'severity', type: 'varchar', length: 20 })
  severity: string;

  @Column({ name: 'applies_to_routes', type: 'jsonb', nullable: true })
  appliesToRoutes: string[] | null;

  @Column({ name: 'monitor_only', type: 'boolean', default: true })
  monitorOnly: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
