/**
 * LegalSignatureService (PHASE 5B — sprint hardening 2026-05-22)
 *
 * Couche persistance + orchestration au-dessus de CryptoSignatureService.
 * Persiste chaque signature dans `mazadtn.legal_signatures` (append-only).
 *
 * Le service expose deux opérations :
 *  - signResource(...) : signe + persiste, appelé après chaque action
 *    juridique critique (best-effort dans LegalService)
 *  - verifyById(id)    : vérifie qu'une signature stockée correspond toujours
 *    à son payload_canonical + clé publique courante
 *
 * Aucune méthode update/delete n'est exposée — append-only by design.
 */
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  LegalSignature,
  LegalSignatureResourceType,
} from '../entities/legal-signature.entity';
import { CryptoSignatureService } from '../../security/services/crypto-signature.service';

export interface SignResourceInput {
  resourceType: LegalSignatureResourceType;
  resourceId: string;
  saleId?: string | null;
  payload: Record<string, any>;
  actor?: { id?: string | null; sub?: string | null; role?: string | null };
  metadata?: Record<string, any>;
}

export interface VerificationResult {
  valid: boolean;
  signatureId: string;
  resourceType: string;
  resourceId: string;
  signedAt: Date;
  algorithm: string;
  publicKeyFingerprint: string;
  payloadHash: string;
  /** Détaille pourquoi la vérification échoue, si applicable */
  reason?: string;
}

@Injectable()
export class LegalSignatureService {
  private readonly logger = new Logger(LegalSignatureService.name);

  constructor(
    @InjectRepository(LegalSignature)
    private readonly repo: Repository<LegalSignature>,
    private readonly cryptoService: CryptoSignatureService,
  ) {}

  /**
   * Signe un payload + persiste. Lève en cas d'erreur — l'appelant doit
   * wrapper dans try/catch best-effort pour ne jamais casser le workflow
   * métier (cf. supervisorPublish / assignBailiff).
   */
  async signResource(input: SignResourceInput): Promise<LegalSignature> {
    const result = this.cryptoService.sign(input.payload);
    const actorId = input.actor?.id || input.actor?.sub || null;
    const actorRole = input.actor?.role || null;
    const row = this.repo.create({
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      saleId: input.saleId ?? null,
      signedByUserId: actorId,
      signedByRole: actorRole,
      payloadHash: result.payloadHash,
      payloadCanonical: input.payload,
      signature: result.signature,
      algorithm: result.algorithm,
      publicKeyFingerprint: result.publicKeyFingerprint,
      metadata: input.metadata ?? null,
    });
    const saved = await this.repo.save(row);
    this.logger.log(
      `[5B] Signed ${input.resourceType} resource=${input.resourceId} sig_id=${saved.id} ` +
        `hash=${result.payloadHash.slice(0, 16)}… fp=${result.publicKeyFingerprint.slice(0, 16)}…`,
    );
    return saved;
  }

  /** Récupère toutes les signatures liées à une vente (toutes resource types). */
  async listForSale(saleId: string): Promise<LegalSignature[]> {
    return this.repo.find({
      where: { saleId },
      order: { signedAt: 'ASC' },
    });
  }

  /** Récupère toutes les signatures d'une ressource précise. */
  async listForResource(
    resourceType: LegalSignatureResourceType,
    resourceId: string,
  ): Promise<LegalSignature[]> {
    return this.repo.find({
      where: { resourceType, resourceId },
      order: { signedAt: 'ASC' },
    });
  }

  /** Récupère une signature par ID. */
  async getById(id: string): Promise<LegalSignature> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException(`Signature ${id} introuvable.`);
    return row;
  }

  /**
   * Vérifie une signature stockée :
   *  1. La clé publique courante a-t-elle bien le fingerprint enregistré ?
   *     (sinon : key rotation, on retourne tout de même `valid` si la sig est OK
   *     avec l'ancienne fingerprint stockée — mais on flag le mismatch)
   *  2. La signature correspond-elle au payload_canonical stocké ?
   *  3. Le payload_hash recomputé est-il identique ?
   */
  async verifyById(id: string): Promise<VerificationResult> {
    const row = await this.getById(id);

    // Recompute hash pour vérifier que le payload_canonical n'a pas été altéré
    const recomputedHash = this.cryptoService.computePayloadHash(
      row.payloadCanonical,
    );
    if (recomputedHash !== row.payloadHash) {
      return {
        valid: false,
        signatureId: row.id,
        resourceType: row.resourceType,
        resourceId: row.resourceId,
        signedAt: row.signedAt,
        algorithm: row.algorithm,
        publicKeyFingerprint: row.publicKeyFingerprint,
        payloadHash: row.payloadHash,
        reason:
          `Payload tampered : hash stocké=${row.payloadHash.slice(0, 16)}… ` +
          `vs recomputed=${recomputedHash.slice(0, 16)}…`,
      };
    }

    const currentFingerprint = this.cryptoService.getPublicKeyFingerprint();
    const fingerprintMatch = currentFingerprint === row.publicKeyFingerprint;

    const valid = this.cryptoService.verify(row.payloadCanonical, row.signature);
    return {
      valid,
      signatureId: row.id,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      signedAt: row.signedAt,
      algorithm: row.algorithm,
      publicKeyFingerprint: row.publicKeyFingerprint,
      payloadHash: row.payloadHash,
      reason: !valid
        ? fingerprintMatch
          ? 'Signature invalide pour la clé publique courante (corruption ?)'
          : `Signature non vérifiable : la clé courante (${currentFingerprint.slice(0, 16)}…) ne correspond pas à la fingerprint stockée (${row.publicKeyFingerprint.slice(0, 16)}…). Une rotation de clé a eu lieu — utilisez l'ancienne clé publique pour vérifier hors-ligne.`
        : undefined,
    };
  }
}
