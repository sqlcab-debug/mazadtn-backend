import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Une version immutable d'une vente, créée à chaque transition critique.
 * Append-only — un trigger PostgreSQL (PHASE 3C) refusera tout UPDATE/DELETE
 * physique pour garantir la non-altération.
 *
 * Hash chain :
 *   current_hash = SHA-256(previous_hash || payload_hash || version_no || actor_id || created_at_utc)
 *
 * Reconstruction historique :
 *   SELECT * FROM sale_versions WHERE entity_id = $1 ORDER BY version_no ASC
 */
@Entity({ name: 'sale_versions', schema: 'mazadtn' })
@Index('idx_sale_versions_entity', ['entityId', 'versionNo'])
export class SaleVersion {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'entity_id', type: 'uuid' })
  entityId!: string;

  @Column({ name: 'version_no', type: 'int' })
  versionNo!: number;

  @Column({ name: 'payload', type: 'jsonb' })
  payload!: Record<string, any>;

  @Column({ name: 'payload_hash', type: 'varchar', length: 64 })
  payloadHash!: string;

  @Column({ name: 'previous_hash', type: 'varchar', length: 64, nullable: true })
  previousHash!: string | null;

  @Column({ name: 'current_hash', type: 'varchar', length: 64 })
  currentHash!: string;

  @Column({ name: 'actor_id', type: 'uuid', nullable: true })
  actorId!: string | null;

  @Column({ name: 'actor_role', type: 'varchar', length: 30, nullable: true })
  actorRole!: string | null;

  @Column({ name: 'reason', type: 'text', nullable: true })
  reason!: string | null;

  @Column({ name: 'event_type', type: 'varchar', length: 30, default: 'updated' })
  eventType!: string;

  @Column({ name: 'metadata', type: 'jsonb', nullable: true })
  metadata!: Record<string, any> | null;

  @CreateDateColumn({ name: 'created_at_utc', type: 'timestamptz' })
  createdAtUtc!: Date;
}
