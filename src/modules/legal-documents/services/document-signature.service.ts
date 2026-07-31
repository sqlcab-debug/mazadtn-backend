/**
 * DocumentSignatureService
 * (Sprint legal-documents 2026-05-26)
 *
 * Signe cryptographiquement les procès-verbaux numériques.
 * Utilise le CryptoSignatureService existant (Ed25519) via SecurityModule.
 * Enregistre la signature dans LegalSignatureService pour audit complet.
 *
 * Le payload signé inclut :
 *  - documentNumber (unicité)
 *  - actionType
 *  - saleId / legalReviewId
 *  - generatedBy / generatedByRole
 *  - generatedAt (ISO)
 *  - currentHash (hash chain)
 *  - pdfSha256 (intégrité PDF)
 *
 * SAFE MODE : best-effort — ne bloque jamais le workflow si la signature échoue.
 */
import { Injectable, Logger } from '@nestjs/common';
import { CryptoSignatureService } from '../../security/services/crypto-signature.service';
import { LegalDocumentActionType } from '../entities/legal-document.entity';

export interface DocumentSignatureInput {
  documentNumber: string;
  actionType: LegalDocumentActionType;
  saleId?: string | null;
  legalReviewId?: string | null;
  generatedBy: string;
  generatedByRole: string;
  generatedAt: Date;
  currentHash: string | null;
  pdfSha256: string | null;
}

export interface DocumentSignatureResult {
  /** ID de la LegalSignature créée (UUID) — null si erreur */
  signatureId: string | null;
  /** Hash SHA-256 du payload canonique signé */
  payloadHash: string | null;
  /** Empreinte de la clé publique utilisée */
  publicKeyFingerprint: string | null;
  /** Algorithme (toujours 'ed25519') */
  algorithm: string;
  /** true si la signature a été créée avec succès */
  success: boolean;
  error?: string;
}

@Injectable()
export class DocumentSignatureService {
  private readonly logger = new Logger(DocumentSignatureService.name);

  constructor(
    private readonly cryptoService: CryptoSignatureService,
  ) {}

  /**
   * Signe le procès-verbal et retourne le résultat.
   *
   * Note : l'enregistrement DB de la signature est géré directement
   * par LegalDocumentService (via DataSource.query) pour éviter une
   * dépendance circulaire avec LegalModule.
   *
   * @returns DocumentSignatureResult — jamais null, success=false en cas d'erreur
   */
  async signDocument(input: DocumentSignatureInput): Promise<DocumentSignatureResult> {
    try {
      // Payload canonique du PV (reproduit hors-ligne par le tribunal)
      const payload: Record<string, any> = {
        documentNumber: input.documentNumber,
        actionType: input.actionType,
        saleId: input.saleId ?? null,
        legalReviewId: input.legalReviewId ?? null,
        generatedBy: input.generatedBy,
        generatedByRole: input.generatedByRole,
        generatedAt: input.generatedAt.toISOString(),
        currentHash: input.currentHash ?? null,
        pdfSha256: input.pdfSha256 ?? null,
      };

      const result = this.cryptoService.sign(payload);

      this.logger.log(
        `[DOC-SIG] PV ${input.documentNumber} signé — ` +
        `hash=${result.payloadHash.slice(0, 16)}… ` +
        `fp=${result.publicKeyFingerprint.slice(0, 16)}…`,
      );

      return {
        signatureId: null, // Sera mis à jour par LegalDocumentService après INSERT
        payloadHash: result.payloadHash,
        publicKeyFingerprint: result.publicKeyFingerprint,
        algorithm: result.algorithm,
        success: true,
      };
    } catch (err: any) {
      this.logger.error(
        `[DOC-SIG] Erreur signature PV ${input.documentNumber}: ${err?.message}`,
      );
      return {
        signatureId: null,
        payloadHash: null,
        publicKeyFingerprint: null,
        algorithm: 'ed25519',
        success: false,
        error: err?.message,
      };
    }
  }

  /**
   * Signe le payload canonique et retourne la signature complète.
   * Utilisé par LegalDocumentService pour persister dans legal_signatures.
   */
  signPayload(payload: Record<string, any>): {
    signature: string;
    payloadHash: string;
    algorithm: string;
    publicKeyFingerprint: string;
  } | null {
    try {
      return this.cryptoService.sign(payload);
    } catch (err: any) {
      this.logger.error(`[DOC-SIG] signPayload erreur: ${err?.message}`);
      return null;
    }
  }

  /** Retourne l'empreinte de la clé publique courante */
  getPublicKeyFingerprint(): string {
    try {
      return this.cryptoService.getPublicKeyFingerprint();
    } catch {
      return 'unavailable';
    }
  }
}
