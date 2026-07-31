/**
 * ActivityLogChainService (PHASE 3B — sprint hardening 2026-05-22)
 *
 * Wrapper autour de mazadtn.activity_logs qui ajoute une CHAÎNE DE HASH
 * append-only :
 *
 *   previous_hash = current_hash du dernier log inséré (NULL pour le 1er)
 *   payload_hash  = SHA-256(canonicalJsonStringify(payload))
 *   current_hash  = SHA-256(previous_hash || payload_hash || meta)
 *
 * Détection d'altération :
 *   - Si un log est UPDATE/DELETE manuel, le previous_hash du suivant
 *     ne correspondra plus → chaîne cassée détectable par verifyChain().
 *   - Si previous_hash + current_hash sont reforgés, payload_hash ne
 *     pourra pas être recalculé sans payload original.
 *
 * Append-only enforcement DB-level :
 *   PHASE 3C ajoutera un trigger PG REVOKE UPDATE/DELETE qui rendra
 *   physiquement impossible toute modification après insertion.
 *
 * Concurrence :
 *   Advisory lock global (key=0) lors de chaque insert pour éviter race
 *   sur previous_hash. Coût acceptable (~ns) vs intégrité.
 */
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { canonicalJsonStringify, sha256Hex } from './versioning.service';

export interface ChainedLogInput {
  action: string;
  entityType: string;
  entityId?: string | null;
  entityLabel?: string | null;
  actorId?: string | null;
  actorRole?: string | null;
  actorEmail?: string | null;
  category?: string | null;
  severity?: string | null;
  previousStatus?: string | null;
  newStatus?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
  snapshotBefore?: Record<string, any> | null;
  snapshotAfter?: Record<string, any> | null;
  details?: string | null;
  metadata?: Record<string, any> | null;
}

@Injectable()
export class ActivityLogChainService {
  private readonly logger = new Logger(ActivityLogChainService.name);

  /** Clé d'advisory lock global pour la chaîne activity_logs (constant). */
  private static readonly CHAIN_LOCK_KEY = 7424242424242424242n;

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Calcule current_hash d'un log activity_logs.
   * Signature stable, déterministe.
   */
  computeChainHash(args: {
    previousHash: string | null;
    payloadHash: string;
    action: string;
    entityId: string | null;
    actorId: string | null;
  }): string {
    const input = [
      args.previousHash || '',
      args.payloadHash,
      args.action,
      args.entityId || '',
      args.actorId || '',
    ].join('|');
    return sha256Hex(input);
  }

  /**
   * Hash le payload canonique (snapshot_before + snapshot_after + action).
   */
  computePayloadHash(args: {
    action: string;
    snapshotBefore?: Record<string, any> | null;
    snapshotAfter?: Record<string, any> | null;
  }): string {
    return sha256Hex(
      canonicalJsonStringify({
        action: args.action,
        before: args.snapshotBefore ?? null,
        after: args.snapshotAfter ?? null,
      }),
    );
  }

  /**
   * Insère un log activity_logs avec hash chain.
   * Append-only — la table ne supporte que des INSERTs (cf 3C trigger).
   */
  async writeChainedLog(
    input: ChainedLogInput,
  ): Promise<{ id: string; currentHash: string }> {
    return this.dataSource.transaction(async (manager) => {
      // P0-8 — La chaîne activity_logs est GLOBALE et linéaire : un partitionnement
      // du lock par entité forkerait la chaîne (cf. audit-lock-analysis.md). On
      // conserve donc le lock global (sérialisation = invariant préservé), mais on
      // le BORNE par un timeout pour éliminer le blocage indéfini (P0-8/P3-18).
      // Si le lock n'est pas acquis à temps, la requête échoue et la transaction
      // ROLLBACK → aucun INSERT → aucun fork possible.
      const lockTimeoutMs = Math.max(
        100,
        Math.min(
          60_000,
          Number(process.env.AUDIT_CHAIN_LOCK_TIMEOUT_MS) || 3000,
        ),
      );
      await manager.query(`SET LOCAL lock_timeout = '${lockTimeoutMs}ms'`);
      await manager.query(
        `SET LOCAL statement_timeout = '${lockTimeoutMs * 3}ms'`,
      );

      // Lock global pour empêcher race conditions sur previous_hash
      await manager.query('SELECT pg_advisory_xact_lock($1)', [
        ActivityLogChainService.CHAIN_LOCK_KEY.toString(),
      ]);

      // Lit le dernier hash global de la chaîne
      const last = await manager.query(
        `SELECT current_hash
         FROM mazadtn.activity_logs
         WHERE current_hash IS NOT NULL
         ORDER BY created_at DESC, id DESC
         LIMIT 1`,
      );
      const previousHash: string | null = last?.[0]?.current_hash ?? null;

      const payloadHash = this.computePayloadHash({
        action: input.action,
        snapshotBefore: input.snapshotBefore,
        snapshotAfter: input.snapshotAfter,
      });
      const currentHash = this.computeChainHash({
        previousHash,
        payloadHash,
        action: input.action,
        entityId: input.entityId ?? null,
        actorId: input.actorId ?? null,
      });

      const inserted = await manager.query(
        `INSERT INTO mazadtn.activity_logs (
           action, entity_type, entity_id, entity_label,
           actor_id, actor_role, actor_email,
           category, severity, previous_status, new_status,
           ip_address, user_agent, request_id,
           snapshot_before, snapshot_after, details,
           integrity_hash, payload_hash, previous_hash, current_hash,
           created_at
         ) VALUES (
           $1, $2, $3, $4,
           $5, $6, $7,
           $8, $9, $10, $11,
           $12, $13, $14,
           $15, $16, $17,
           $18, $19, $20, $21,
           NOW()
         )
         RETURNING id`,
        [
          input.action,
          input.entityType,
          input.entityId ?? null,
          input.entityLabel ?? null,
          input.actorId ?? null,
          input.actorRole ?? null,
          input.actorEmail ?? null,
          input.category ?? null,
          input.severity ?? null,
          input.previousStatus ?? null,
          input.newStatus ?? null,
          input.ipAddress ?? null,
          input.userAgent ?? null,
          input.requestId ?? null,
          input.snapshotBefore ? JSON.stringify(input.snapshotBefore) : null,
          input.snapshotAfter ? JSON.stringify(input.snapshotAfter) : null,
          input.details ?? null,
          // integrity_hash legacy (compat) = current_hash
          currentHash,
          payloadHash,
          previousHash,
          currentHash,
        ],
      );

      return {
        id: inserted?.[0]?.id,
        currentHash,
      };
    });
  }

  /**
   * Vérifie l'intégrité de la chaîne globale activity_logs.
   * Coûteux sur grosse table — à utiliser en background uniquement.
   *
   * Retourne { valid: true } si la chaîne est intacte, sinon le premier
   * point de cassure.
   */
  async verifyChain(limit: number = 10_000): Promise<{
    valid: boolean;
    checked: number;
    firstBrokenId?: string;
    expectedPreviousHash?: string;
    actualPreviousHash?: string;
  }> {
    const rows = await this.dataSource.query(
      `SELECT id, action, entity_id, actor_id, previous_hash, current_hash, payload_hash
       FROM mazadtn.activity_logs
       WHERE current_hash IS NOT NULL
       ORDER BY created_at ASC, id ASC
       LIMIT $1`,
      [limit],
    );
    let chainPrev: string | null = null;
    for (const r of rows) {
      if (r.previous_hash !== chainPrev) {
        return {
          valid: false,
          checked: rows.length,
          firstBrokenId: r.id,
          expectedPreviousHash: chainPrev || '',
          actualPreviousHash: r.previous_hash || '',
        };
      }
      const expectedCurrent = this.computeChainHash({
        previousHash: chainPrev,
        payloadHash: r.payload_hash,
        action: r.action,
        entityId: r.entity_id,
        actorId: r.actor_id,
      });
      if (expectedCurrent !== r.current_hash) {
        return {
          valid: false,
          checked: rows.length,
          firstBrokenId: r.id,
          expectedPreviousHash: expectedCurrent,
          actualPreviousHash: r.current_hash,
        };
      }
      chainPrev = r.current_hash;
    }
    return { valid: true, checked: rows.length };
  }
}
