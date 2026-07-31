/**
 * VersioningService (PHASE 3A — sprint hardening 2026-05-22)
 *
 * Crée des snapshots immutables de chaque entité (sale, lot) avec :
 *   - serialization JSON canonique (clés triées) — reproductible
 *   - payload_hash = SHA-256 du payload sérialisé
 *   - previous_hash = current_hash de la version N-1
 *   - current_hash  = SHA-256(previous_hash || payload_hash || meta)
 *
 * Append-only : n'expose AUCUNE méthode update/delete. Une fois une
 * version créée, elle est figée. La détection d'altération se fait en
 * recomputant la chaîne.
 *
 * Concurrence : un advisory lock par entité empêche deux versions
 * concurrentes d'écrire le même version_no.
 */
import {
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import * as crypto from 'crypto';
import { SaleVersion } from './entities/sale-version.entity';
import { LotVersion } from './entities/lot-version.entity';

export type VersioningEventType =
  | 'created'
  | 'updated'
  | 'published'
  | 'cancelled'
  | 'returned'
  | 'deleted'
  | 'snapshot';

export interface ActorContext {
  id?: string | null;
  sub?: string | null;
  role?: string | null;
}

export interface CreateVersionInput {
  entityId: string;
  payload: Record<string, any>;
  eventType: VersioningEventType;
  actor?: ActorContext;
  reason?: string;
  metadata?: Record<string, any>;
  /** Pour LotVersion uniquement — sale_id parent */
  saleId?: string;
}

/**
 * Sérialise un objet en JSON avec clés triées récursivement.
 * Garantit que deux objets sémantiquement identiques produiront la même chaîne.
 */
export function canonicalJsonStringify(obj: any): string {
  if (obj === null || obj === undefined) return JSON.stringify(obj);
  if (typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) {
    return '[' + obj.map((x) => canonicalJsonStringify(x)).join(',') + ']';
  }
  const keys = Object.keys(obj).sort();
  return (
    '{' +
    keys
      .map((k) => JSON.stringify(k) + ':' + canonicalJsonStringify(obj[k]))
      .join(',') +
    '}'
  );
}

/** SHA-256 hex */
export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

@Injectable()
export class VersioningService {
  private readonly logger = new Logger(VersioningService.name);

  constructor(
    @InjectRepository(SaleVersion)
    private readonly saleVersionRepo: Repository<SaleVersion>,
    @InjectRepository(LotVersion)
    private readonly lotVersionRepo: Repository<LotVersion>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Calcule le current_hash d'une version :
   *   SHA-256(previous_hash || payload_hash || version_no || actor_id || event_type)
   */
  computeChainHash(args: {
    previousHash: string | null;
    payloadHash: string;
    versionNo: number;
    actorId: string | null;
    eventType: string;
  }): string {
    const input = [
      args.previousHash || '',
      args.payloadHash,
      String(args.versionNo),
      args.actorId || '',
      args.eventType,
    ].join('|');
    return sha256Hex(input);
  }

  /**
   * Hash d'un payload (clés triées canoniques pour reproductibilité).
   */
  computePayloadHash(payload: Record<string, any>): string {
    return sha256Hex(canonicalJsonStringify(payload));
  }

  /**
   * Crée une version d'une vente — INSERT seul, jamais UPDATE.
   *
   * Acquiert un advisory lock par sale_id pour éviter deux INSERTs
   * concurrents avec le même version_no (qui violerait l'unique index).
   */
  async createSaleVersion(input: CreateVersionInput): Promise<SaleVersion> {
    return this.dataSource.transaction(async (manager) => {
      // Advisory lock par entityId (hash en bigint stable)
      const lockKey = this.entityIdToLockKey(input.entityId);
      await manager.query('SELECT pg_advisory_xact_lock($1)', [lockKey]);

      // Lire la dernière version pour chaîner
      const last = await manager.query(
        `SELECT version_no, current_hash
         FROM mazadtn.sale_versions
         WHERE entity_id = $1
         ORDER BY version_no DESC
         LIMIT 1`,
        [input.entityId],
      );
      const previousVersionNo = last?.[0]?.version_no ?? 0;
      const previousHash = last?.[0]?.current_hash ?? null;
      const versionNo = previousVersionNo + 1;

      const payloadHash = this.computePayloadHash(input.payload);
      const actorId = input.actor?.id || input.actor?.sub || null;
      const actorRole = input.actor?.role || null;
      const currentHash = this.computeChainHash({
        previousHash,
        payloadHash,
        versionNo,
        actorId,
        eventType: input.eventType,
      });

      const row = this.saleVersionRepo.create({
        entityId: input.entityId,
        versionNo,
        payload: input.payload,
        payloadHash,
        previousHash,
        currentHash,
        actorId,
        actorRole,
        reason: input.reason ?? null,
        eventType: input.eventType,
        metadata: input.metadata ?? null,
      });
      try {
        const saved = await manager.save(SaleVersion, row);
        return saved;
      } catch (err: any) {
        // Si conflit d'unique index, c'est qu'on a perdu une race malgré le lock
        if (
          err?.code === '23505' /* unique_violation */ ||
          /uniq_sale_versions_entity_version/i.test(err?.message || '')
        ) {
          throw new ConflictException(
            `Une autre version concurrente a été créée pour la vente ${input.entityId}. Réessayez.`,
          );
        }
        throw err;
      }
    });
  }

  /**
   * Crée une version d'un lot — INSERT seul.
   */
  async createLotVersion(input: CreateVersionInput): Promise<LotVersion> {
    return this.dataSource.transaction(async (manager) => {
      const lockKey = this.entityIdToLockKey(input.entityId);
      await manager.query('SELECT pg_advisory_xact_lock($1)', [lockKey]);

      const last = await manager.query(
        `SELECT version_no, current_hash
         FROM mazadtn.lot_versions
         WHERE entity_id = $1
         ORDER BY version_no DESC
         LIMIT 1`,
        [input.entityId],
      );
      const previousVersionNo = last?.[0]?.version_no ?? 0;
      const previousHash = last?.[0]?.current_hash ?? null;
      const versionNo = previousVersionNo + 1;

      const payloadHash = this.computePayloadHash(input.payload);
      const actorId = input.actor?.id || input.actor?.sub || null;
      const actorRole = input.actor?.role || null;
      const currentHash = this.computeChainHash({
        previousHash,
        payloadHash,
        versionNo,
        actorId,
        eventType: input.eventType,
      });

      const row = this.lotVersionRepo.create({
        entityId: input.entityId,
        saleId: input.saleId ?? null,
        versionNo,
        payload: input.payload,
        payloadHash,
        previousHash,
        currentHash,
        actorId,
        actorRole,
        reason: input.reason ?? null,
        eventType: input.eventType,
        metadata: input.metadata ?? null,
      });
      try {
        return await manager.save(LotVersion, row);
      } catch (err: any) {
        if (
          err?.code === '23505' ||
          /uniq_lot_versions_entity_version/i.test(err?.message || '')
        ) {
          throw new ConflictException(
            `Version concurrente pour le lot ${input.entityId}. Réessayez.`,
          );
        }
        throw err;
      }
    });
  }

  /**
   * Vérifie l'intégrité de la chaîne pour une entité — utile pour audit
   * juridique (preuve de non-altération).
   *
   * Retourne { valid: true } si la chaîne est intacte, sinon { valid: false,
   * firstBrokenVersion: N, expectedHash, actualHash }.
   */
  async verifySaleChain(entityId: string): Promise<{
    valid: boolean;
    versions: number;
    firstBrokenVersion?: number;
    expectedHash?: string;
    actualHash?: string;
  }> {
    const rows = await this.dataSource.query(
      `SELECT version_no, previous_hash, current_hash, payload_hash,
              actor_id, event_type
       FROM mazadtn.sale_versions
       WHERE entity_id = $1
       ORDER BY version_no ASC`,
      [entityId],
    );
    let chainPrev: string | null = null;
    for (const r of rows) {
      if (r.previous_hash !== chainPrev) {
        return {
          valid: false,
          versions: rows.length,
          firstBrokenVersion: r.version_no,
          expectedHash: chainPrev || '',
          actualHash: r.previous_hash || '',
        };
      }
      const expectedCurrent = this.computeChainHash({
        previousHash: chainPrev,
        payloadHash: r.payload_hash,
        versionNo: r.version_no,
        actorId: r.actor_id,
        eventType: r.event_type,
      });
      if (expectedCurrent !== r.current_hash) {
        return {
          valid: false,
          versions: rows.length,
          firstBrokenVersion: r.version_no,
          expectedHash: expectedCurrent,
          actualHash: r.current_hash,
        };
      }
      chainPrev = r.current_hash;
    }
    return { valid: true, versions: rows.length };
  }

  /**
   * Convertit un UUID en clé de lock bigint stable (pour pg_advisory_xact_lock).
   * On hash en SHA-256 et on prend les 8 premiers bytes interprétés en signed bigint.
   */
  private entityIdToLockKey(entityId: string): string {
    const hash = crypto.createHash('sha256').update(entityId).digest();
    // signed bigint range : -2^63 .. 2^63-1
    const buf = hash.subarray(0, 8);
    // Force le bit de signe à 0 pour rester positif
    buf[0] = buf[0] & 0x7f;
    return buf.readBigUInt64BE(0).toString();
  }
}
