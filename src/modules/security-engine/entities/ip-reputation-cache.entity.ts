import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * SPRINT 2 — Cache de réputation IP. Table additive `mazadtn.ip_reputation_cache`.
 * IP hachée/masquée uniquement (jamais en clair). Entité non enregistrée en Sprint 2.
 */
@Entity({ name: 'ip_reputation_cache', schema: 'mazadtn' })
export class IpReputationCache {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'ip_hash', type: 'varchar', length: 128 })
  ipHash: string;

  @Column({ name: 'ip_masked', type: 'varchar', length: 64, nullable: true })
  ipMasked: string | null;

  @Column({ name: 'country', type: 'varchar', length: 8, nullable: true })
  country: string | null;

  @Column({ name: 'is_vpn', type: 'boolean', default: false })
  isVpn: boolean;

  @Column({ name: 'is_proxy', type: 'boolean', default: false })
  isProxy: boolean;

  @Column({ name: 'is_tor', type: 'boolean', default: false })
  isTor: boolean;

  @Column({ name: 'is_datacenter', type: 'boolean', default: false })
  isDatacenter: boolean;

  @Column({ name: 'provider', type: 'varchar', length: 60, nullable: true })
  provider: string | null;

  @Column({ name: 'risk_score', type: 'int', default: 0 })
  riskScore: number;

  @Column({ name: 'checked_at', type: 'timestamptz' })
  checkedAt: Date;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  @Column({ name: 'metadata', type: 'jsonb', nullable: true })
  metadata: Record<string, any> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
