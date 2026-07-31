/**
 * LegalProofChainService
 * (Sprint legal-documents 2026-05-26)
 *
 * Gère la chaîne de hachage (hash chain) des procès-verbaux.
 * Chaque PV est lié au précédent via :
 *   currentHash = SHA-256( previousHash || canonicalJson(documentPayload) )
 *
 * Le premier document d'une chaîne a previousHash = null (genesis).
 *
 * La chaîne garantit :
 *  - Ordre temporel des PV (impossible de réordonner)
 *  - Détection d'insertion/suppression (hash chain cassée)
 *  - Non-répudiation (chaque PV inclus dans le suivant)
 *
 * Deux chaînes distinctes :
 *  1. Chaîne globale : tous les PV de la plateforme
 *  2. Chaîne par vente : PV d'une même vente (sale_id)
 *
 * Cette implémentation utilise la chaîne par vente (plus pertinente
 * pour preuve judiciaire centrée sur une vente spécifique).
 */
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as crypto from 'node:crypto';
import { LegalDocument } from '../entities/legal-document.entity';

export interface ChainHashResult {
  /** Hash du document précédent dans la chaîne (NULL pour genesis) */
  previousHash: string | null;
  /** Hash calculé pour ce document */
  currentHash: string;
}

@Injectable()
export class LegalProofChainService {
  private readonly logger = new Logger(LegalProofChainService.name);

  constructor(
    @InjectRepository(LegalDocument)
    private readonly repo: Repository<LegalDocument>,
  ) {}

  /**
   * Calcule les hashes pour un nouveau document.
   *
   * Récupère le dernier document de la vente (ou global si saleId null)
   * et calcule :
   *   previousHash = last_document.current_hash
   *   currentHash  = SHA256(previousHash || canonicalJson(payload))
   *
   * @param saleId   ID de la vente (peut être null → chaîne globale)
   * @param payload  Payload canonique du nouveau document
   * @returns        ChainHashResult
   */
  async computeChainHashes(
    saleId: string | null,
    payload: Record<string, any>,
  ): Promise<ChainHashResult> {
    try {
      // Récupère le dernier PV de la vente (ou global si saleId null)
      let previousHash: string | null = null;

      if (saleId) {
        const lastDoc = await this.repo.findOne({
          where: { saleId },
          order: { createdAt: 'DESC' },
          select: ['id', 'currentHash', 'createdAt'],
        });
        previousHash = lastDoc?.currentHash ?? null;
      } else {
        // Chaîne globale (dernier PV tous saleId confondus)
        const lastDoc = await this.repo.findOne({
          where: {},
          order: { createdAt: 'DESC' },
          select: ['id', 'currentHash', 'createdAt'],
        });
        previousHash = lastDoc?.currentHash ?? null;
      }

      // currentHash = SHA256( (previousHash || "genesis") + JSON_canonique )
      const canonicalStr = this.canonicalJson(payload);
      const hashInput = (previousHash ?? 'genesis') + '|' + canonicalStr;
      const currentHash = crypto
        .createHash('sha256')
        .update(hashInput, 'utf8')
        .digest('hex');

      this.logger.debug(
        `[CHAIN] saleId=${saleId || 'global'} ` +
          `prev=${previousHash?.slice(0, 16) ?? 'genesis'}… ` +
          `curr=${currentHash.slice(0, 16)}…`,
      );

      return { previousHash, currentHash };
    } catch (err: any) {
      // P0-11 (V2) — PLUS de fallback silencieux. Retourner un hash sans lien
      // (previousHash=null) masquerait une rupture de chaîne et produirait une
      // preuve juridique fausse. On échoue explicitement : l'appelant (PV)
      // n'est pas généré et l'incident est tracé CRITICAL.
      this.logger.error(
        `[CHAIN][P0-11][CRITICAL] Calcul hash chain impossible (sale=${saleId ?? 'global'}): ${err?.message}`,
      );
      throw new Error(
        `LEGAL_CHAIN_COMPUTE_FAILED: ${err?.message ?? 'unknown'}`,
      );
    }
  }

  /**
   * Vérifie la chaîne de hachage pour une vente.
   * Retourne true si tous les liens sont valides.
   *
   * @param saleId  ID de la vente à vérifier
   */
  async verifySaleChain(saleId: string): Promise<{
    valid: boolean;
    documentsChecked: number;
    firstBrokenAt?: string;
    errors: string[];
  }> {
    const docs = await this.repo.find({
      where: { saleId },
      order: { createdAt: 'ASC' },
      select: [
        'id',
        'documentNumber',
        'previousHash',
        'currentHash',
        'immutableSnapshot',
        'createdAt',
      ],
    });

    if (docs.length === 0) {
      return { valid: true, documentsChecked: 0, errors: [] };
    }

    const errors: string[] = [];
    let prevHash: string | null = null;

    for (const doc of docs) {
      // Vérifie que previousHash du doc = currentHash du précédent
      if (doc.previousHash !== prevHash) {
        errors.push(
          `PV ${doc.documentNumber} : previousHash=${doc.previousHash?.slice(0, 16) ?? 'null'} ` +
            `expected=${prevHash?.slice(0, 16) ?? 'null'}`,
        );
        return {
          valid: false,
          documentsChecked: docs.indexOf(doc) + 1,
          firstBrokenAt: doc.id,
          errors,
        };
      }

      // Vérifie currentHash si le snapshot est disponible
      if (doc.immutableSnapshot && doc.currentHash) {
        const expectedHash = this.recomputeHash(
          prevHash,
          doc.immutableSnapshot,
        );
        if (expectedHash !== doc.currentHash) {
          errors.push(
            `PV ${doc.documentNumber} : currentHash tampered — ` +
              `stored=${doc.currentHash.slice(0, 16)} ` +
              `recomputed=${expectedHash.slice(0, 16)}`,
          );
          return {
            valid: false,
            documentsChecked: docs.indexOf(doc) + 1,
            firstBrokenAt: doc.id,
            errors,
          };
        }
      }

      prevHash = doc.currentHash;
    }

    return { valid: true, documentsChecked: docs.length, errors: [] };
  }

  /**
   * Recalcule le hash d'un document (pour vérification).
   */
  private recomputeHash(
    previousHash: string | null,
    payload: Record<string, any>,
  ): string {
    const canonicalStr = this.canonicalJson(payload);
    const hashInput = (previousHash ?? 'genesis') + '|' + canonicalStr;
    return crypto.createHash('sha256').update(hashInput, 'utf8').digest('hex');
  }

  /**
   * Sérialisation JSON canonique (clés triées récursivement).
   * Reproduit exactement le comportement de canonicalJsonStringify
   * de versioning.service et crypto-signature.service.
   */
  private canonicalJson(obj: any): string {
    if (obj === null || obj === undefined) return JSON.stringify(obj);
    if (typeof obj !== 'object') return JSON.stringify(obj);
    if (Array.isArray(obj)) {
      return '[' + obj.map((x) => this.canonicalJson(x)).join(',') + ']';
    }
    const sorted = Object.keys(obj)
      .sort()
      .map((k) => JSON.stringify(k) + ':' + this.canonicalJson(obj[k]))
      .join(',');
    return '{' + sorted + '}';
  }
}
