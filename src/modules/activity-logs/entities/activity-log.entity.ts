import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * P8-FIX (2026-05-25) : synchronisation complète de l'entité TypeORM avec
 * le schéma DB réel (audit faille I02).
 *
 * La table activity_logs contient deux couches de colonnes :
 *  - Colonnes legacy (insérées via writeActivityLog raw SQL) :
 *      entity, user_email, user_name, metadata
 *  - Colonnes Phase 3B hash-chain (insérées via ActivityLogChainService) :
 *      entity_type, entity_label, actor_id, actor_role, actor_email,
 *      category, severity, previous_status, new_status,
 *      ip_address, user_agent, request_id,
 *      snapshot_before, snapshot_after,
 *      integrity_hash, payload_hash, previous_hash, current_hash
 *
 * Toutes les colonnes déclarées nullable: true pour compatibilité ascendante
 * avec les lignes existantes sans ces champs.
 */
@Entity({ name: 'activity_logs', schema: 'mazadtn' })
export class ActivityLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', nullable: true })
  action: string;

  // ── Colonnes legacy ──────────────────────────────────────────────────────

  /** Colonne legacy (raw SQL direct). entity_type est la version Phase 3B. */
  @Column({ type: 'varchar', nullable: true })
  entity: string;

  @Column({ type: 'varchar', name: 'entity_id', nullable: true })
  entityId: string;

  @Column({ type: 'varchar', name: 'user_email', nullable: true })
  userEmail: string;

  @Column({ type: 'varchar', name: 'user_name', nullable: true })
  userName: string;

  @Column({ type: 'text', nullable: true })
  details: string;

  @Column({ type: 'jsonb', nullable: true })
  metadata: any;

  // ── Colonnes Phase 3B (hash-chain + audit étendu) ────────────────────────

  @Column({ type: 'varchar', name: 'entity_type', nullable: true })
  entityType?: string | null;

  @Column({ type: 'varchar', name: 'entity_label', nullable: true })
  entityLabel?: string | null;

  @Column({ type: 'uuid', name: 'actor_id', nullable: true })
  actorId?: string | null;

  @Column({ type: 'varchar', name: 'actor_role', nullable: true })
  actorRole?: string | null;

  @Column({ type: 'varchar', name: 'actor_email', nullable: true })
  actorEmail?: string | null;

  @Column({ type: 'varchar', nullable: true })
  category?: string | null;

  @Column({ type: 'varchar', nullable: true })
  severity?: string | null;

  @Column({ type: 'varchar', name: 'previous_status', nullable: true })
  previousStatus?: string | null;

  @Column({ type: 'varchar', name: 'new_status', nullable: true })
  newStatus?: string | null;

  @Column({ type: 'varchar', name: 'ip_address', nullable: true })
  ipAddress?: string | null;

  @Column({ type: 'varchar', name: 'user_agent', nullable: true })
  userAgent?: string | null;

  @Column({ type: 'varchar', name: 'request_id', nullable: true })
  requestId?: string | null;

  @Column({ type: 'jsonb', name: 'snapshot_before', nullable: true })
  snapshotBefore?: Record<string, any> | null;

  @Column({ type: 'jsonb', name: 'snapshot_after', nullable: true })
  snapshotAfter?: Record<string, any> | null;

  /** integrity_hash legacy — alias de current_hash (compat PHASE 3B) */
  @Column({ type: 'varchar', name: 'integrity_hash', nullable: true })
  integrityHash?: string | null;

  @Column({ type: 'varchar', name: 'payload_hash', nullable: true })
  payloadHash?: string | null;

  @Column({ type: 'varchar', name: 'previous_hash', nullable: true })
  previousHash?: string | null;

  @Column({ type: 'varchar', name: 'current_hash', nullable: true })
  currentHash?: string | null;

  @CreateDateColumn({ type: 'timestamp', name: 'created_at' })
  createdAt: Date;
}