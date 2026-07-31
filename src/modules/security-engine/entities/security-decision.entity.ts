import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * SPRINT 2 — Décision sécurité tracée. Table additive `mazadtn.security_decisions`.
 * En V1, enforcement_enabled=false et monitor_only=true (aucun blocage).
 */
@Entity({ name: 'security_decisions', schema: 'mazadtn' })
export class SecurityDecision {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId: string | null;

  @Column({ name: 'ip_hash', type: 'varchar', length: 128, nullable: true })
  ipHash: string | null;

  @Column({ name: 'route', type: 'varchar', length: 255, nullable: true })
  route: string | null;

  @Column({ name: 'method', type: 'varchar', length: 10, nullable: true })
  method: string | null;

  @Column({ name: 'risk_score', type: 'int' })
  riskScore: number;

  @Column({ name: 'decision', type: 'varchar', length: 40 })
  decision: string;

  @Column({ name: 'reason', type: 'text', nullable: true })
  reason: string | null;

  @Column({ name: 'triggered_rules', type: 'jsonb', nullable: true })
  triggeredRules: Record<string, any> | null;

  @Column({ name: 'enforcement_enabled', type: 'boolean', default: false })
  enforcementEnabled: boolean;

  @Column({ name: 'monitor_only', type: 'boolean', default: true })
  monitorOnly: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
