import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * SPRINT 2 — Événement sécurité (monitor only). Table additive `mazadtn.security_events`.
 * PII protégée : IP/User-Agent hachés/masqués, jamais en clair.
 * NB : entité NON enregistrée dans un module en Sprint 2 (aucun effet runtime).
 * Le Sprint 3 l'enregistrera via TypeOrmModule.forFeature.
 */
@Entity({ name: 'security_events', schema: 'mazadtn' })
export class SecurityEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId: string | null;

  @Column({ name: 'role', type: 'varchar', length: 40, nullable: true })
  role: string | null;

  @Column({ name: 'ip_hash', type: 'varchar', length: 128, nullable: true })
  ipHash: string | null;

  @Column({ name: 'ip_masked', type: 'varchar', length: 64, nullable: true })
  ipMasked: string | null;

  @Column({ name: 'country', type: 'varchar', length: 8, nullable: true })
  country: string | null;

  @Column({ name: 'user_agent_hash', type: 'varchar', length: 128, nullable: true })
  userAgentHash: string | null;

  @Column({ name: 'route', type: 'varchar', length: 255 })
  route: string;

  @Column({ name: 'method', type: 'varchar', length: 10 })
  method: string;

  @Column({ name: 'risk_score', type: 'int', default: 0 })
  riskScore: number;

  @Column({ name: 'event_type', type: 'varchar', length: 60 })
  eventType: string;

  @Column({ name: 'decision', type: 'varchar', length: 40 })
  decision: string;

  @Column({ name: 'metadata', type: 'jsonb', nullable: true })
  metadata: Record<string, any> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
