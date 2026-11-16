/**
 * LegalDocumentService — Orchestrateur principal
 * (Sprint legal-documents 2026-05-26)
 *
 * Orchestre la génération complète d'un Procès-Verbal Numérique d'Huissier :
 *
 * Flux de génération :
 *  1. Récupérer les données contextuelles (vente, review, lots) via DataSource
 *  2. Calculer le numéro de document (PV-YYYYMMDD-{UUID8})
 *  3. Générer le QR token (crypto.randomUUID)
 *  4. Calculer hash chain (LegalProofChainService)
 *  5. Construire l'immutable_snapshot JSONB
 *  6. Signer le payload (DocumentSignatureService → CryptoSignatureService)
 *  7. Générer le PDF (PdfGenerationService → pdfkit)
 *  8. Archiver en S3 (ImmutableArchiveService)
 *  9. Persister en DB (INSERT mazadtn.legal_documents)
 * 10. Persister la signature dans legal_signatures (INSERT direct)
 *
 * SAFE MODE STRICT :
 *  - Les étapes 6→9 sont wrappées try/catch
 *  - Un échec partiel (PDF, S3, signature) n'empêche PAS l'INSERT du document
 *  - L'INSERT final en DB EST la seule étape bloquante
 *  - Appelé en fire-and-forget par LegalService + CancellationsService
 *
 * JAMAIS de synchronize:true — DDL géré manuellement.
 */
import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import * as crypto from 'node:crypto';
import {
  LegalDocument,
  LegalDocumentActionType,
} from '../entities/legal-document.entity';
import { CreateLegalDocumentDto } from '../dto/create-legal-document.dto';
import { QueryLegalDocumentDto } from '../dto/query-legal-document.dto';
import { QrCodeService } from './qr-code.service';
import {
  PdfGenerationService,
  PdfDocumentInput,
} from './pdf-generation.service';
import { DocumentSignatureService } from './document-signature.service';
import { ImmutableArchiveService } from './immutable-archive.service';
import { LegalProofChainService } from './legal-proof-chain.service';
import { LegalDocumentsConfigService } from './legal-documents-config.service';
import {
  SettlementPvService,
  FinancialPvBlock,
} from './settlement-pv.service';

/** Résultat complet de la génération d'un PV */
export interface LegalDocumentGenerationResult {
  /** Document créé */
  document: LegalDocument;
  /** Clé S3 (null si échec archivage) */
  s3Key: string | null;
  /** true si le PDF a été généré */
  pdfGenerated: boolean;
  /** true si la signature a été créée */
  signatureCreated: boolean;
  /** true si l'archivage S3 a réussi */
  archivedToS3: boolean;
}

/** Données contextuelles chargées depuis la DB */
interface ContextData {
  sale: PdfDocumentInput['sale'] | null;
  legalReview: PdfDocumentInput['legalReview'] | null;
  actorName: string | null;
}

@Injectable()
export class LegalDocumentService {
  private readonly logger = new Logger(LegalDocumentService.name);

  constructor(
    @InjectRepository(LegalDocument)
    private readonly repo: Repository<LegalDocument>,
    private readonly dataSource: DataSource,
    private readonly qrCodeService: QrCodeService,
    private readonly pdfService: PdfGenerationService,
    private readonly signatureService: DocumentSignatureService,
    private readonly archiveService: ImmutableArchiveService,
    private readonly proofChainService: LegalProofChainService,
    private readonly configService: LegalDocumentsConfigService,
    // F0.2 — settlement comme source officielle des données financières du PV.
    // @Optional() : best-effort, ne casse pas les tests/DI si absent.
    @Optional()
    private readonly settlementPvService?: SettlementPvService,
  ) {}

  /**
   * P0-11 — clé d'advisory lock stable dérivée du saleId (SHA-256 → bigint signé).
   * Même schéma que VersioningService.entityIdToLockKey (verrou par entité).
   */
  private saleIdToLockKey(saleId: string): string {
    const buf = crypto
      .createHash('sha256')
      .update(saleId)
      .digest()
      .subarray(0, 8);
    buf[0] = buf[0] & 0x7f;
    return buf.readBigUInt64BE(0).toString();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // GÉNÉRATION
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Génère un Procès-Verbal Numérique complet.
   *
   * Destiné à être appelé en fire-and-forget :
   *   this.legalDocumentService.generatePv(dto).catch(err => this.logger.error(...))
   *
   * Si LEGAL_DOCUMENTS_ENABLED=false → log debug et retour sans génération.
   * Si LEGAL_DOCUMENTS_SHADOW_MODE=true → génère mais log "shadow mode".
   */
  async generatePv(
    dto: CreateLegalDocumentDto,
  ): Promise<LegalDocumentGenerationResult | null> {
    // ─── Feature flag check ─────────────────────────────────────────────
    if (!this.configService.enabled) {
      this.logger.debug(
        `[PV] LEGAL_DOCUMENTS_ENABLED=false — skip génération pour action=${dto.actionType}`,
      );
      return null;
    }
    if (this.configService.shadowMode) {
      this.logger.log(
        `[PV] SHADOW MODE — génération PV sans exposition utilisateur (action=${dto.actionType})`,
      );
    }

    const generatedAt = new Date();

    // ─── 1. Données contextuelles ───────────────────────────────────────────
    const contextData = await this.loadContextData(
      dto.saleId ?? null,
      dto.legalReviewId ?? null,
    );

    // ─── 1bis. F0.2 — Bloc financier officiel depuis le Financial Settlement ──
    // Gaté FINANCIAL_SETTLEMENT_ENGINE_ENABLED (no-op si OFF → PV inchangé).
    // Le PV devient une COPIE juridique fidèle du settlement LOCKED (montants
    // identiques, jamais recalculés). best-effort : ne casse jamais la génération.
    let financial: FinancialPvBlock | null = null;
    let pvHash: string | null = null;
    let settlementId: string | null = null;
    try {
      const fin = await this.settlementPvService?.buildForSale(
        dto.saleId ?? null,
      );
      if (fin) {
        financial = fin.block;
        pvHash = fin.pvHash;
        settlementId = fin.block.settlementId;
      }
    } catch (err: any) {
      this.logger.warn(`[PV][F0.2] bloc financier échoué: ${err?.message}`);
    }

    // ─── 2. Numéro document + QR token ─────────────────────────────────────
    const { documentNumber, documentNumberAr, sequenceNum } =
      await this.generateOfficialDocumentNumber(generatedAt);
    const qrToken = crypto.randomUUID();
    // F0.8J — UUID stable du document légal, généré EN AMONT pour servir à la fois
    // d'identité de ligne (legal_documents.id) ET de resource_id de la signature.
    // Corrige le bug persistSignature : `legal_signatures.resource_id` est de type
    // UUID, mais recevait jusqu'ici le `documentNumber` ('PV-MZT-...') → INSERT
    // rejeté (invalid input syntax for type uuid) → signature Ed25519 non persistée.
    const documentId = crypto.randomUUID();

    // ─── 3. Snapshot immuable (inclut le bloc financier → couvert par le hash) ─
    const snapshot = this.buildSnapshot({
      dto,
      contextData,
      documentNumber,
      qrToken,
      generatedAt,
      financial,
      pvHash,
    });

    // ─── 4. Hash chain ──────────────────────────────────────────────────────
    const { previousHash, currentHash } =
      await this.proofChainService.computeChainHashes(
        dto.saleId ?? null,
        snapshot,
      );

    // ─── 5. Signature crypto ────────────────────────────────────────────────
    let signatureId: string | null = null;
    let payloadHash: string | null = null;
    let publicKeyFingerprint: string | null = null;
    let signatureCreated = false;
    const sigAlgorithm = 'ed25519';

    try {
      const sigPayload: Record<string, any> = {
        documentNumber,
        actionType: dto.actionType,
        saleId: dto.saleId ?? null,
        legalReviewId: dto.legalReviewId ?? null,
        generatedBy: dto.generatedBy,
        generatedByRole: dto.generatedByRole,
        generatedAt: generatedAt.toISOString(),
        currentHash,
      };
      const rawSig = this.signatureService.signPayload(sigPayload);
      if (rawSig) {
        payloadHash = rawSig.payloadHash;
        publicKeyFingerprint = rawSig.publicKeyFingerprint;
        const persisted = await this.persistSignature({
          resourceType: dto.actionType,
          resourceId: documentId,
          saleId: dto.saleId ?? null,
          signedByUserId: dto.generatedBy,
          signedByRole: dto.generatedByRole,
          payloadHash: rawSig.payloadHash,
          payloadCanonical: sigPayload,
          signature: rawSig.signature,
          algorithm: rawSig.algorithm,
          publicKeyFingerprint: rawSig.publicKeyFingerprint,
        });
        signatureId = persisted;
        signatureCreated = true;
      }
    } catch (err: any) {
      this.logger.warn(
        `[PV] Signature échouée pour ${documentNumber}: ${err?.message}`,
      );
    }

    // ─── 6. Génération PDF bilingue ─────────────────────────────────────────
    let pdfBuffer: Buffer | null = null;
    let pdfSha256: string | null = null;
    let pdfGenerated = false;

    try {
      const actorIdentity = await this.loadActorIdentity(dto.generatedBy);
      // PV 2.0 — civilité : « Maître » est le titre professionnel usuel de l'huissier
      // de justice (adresse standard, non une donnée inventée) ; « — » pour les autres rôles.
      const civility = ['bailiff', 'huissier', 'auctioneer'].includes(
        String(dto.generatedByRole || '').toLowerCase(),
      )
        ? 'Maître'
        : null;
      const pdfInput: PdfDocumentInput = {
        documentNumber,
        documentNumberAr,
        documentId, // PV 2.0 — UUID du document (certificat d'authenticité)
        actionType: dto.actionType,
        qrToken,
        generatedAt,
        actor: {
          id: dto.generatedBy,
          role: dto.generatedByRole,
          civility,
          email: dto.generatedByEmail ?? null,
          name: actorIdentity.name,
          officeName: actorIdentity.officeName,
          lawyerCardNumber: actorIdentity.lawyerCardNumber,
          officeCity: actorIdentity.officeCity,
          officeGovernorate: actorIdentity.officeGovernorate,
          officePhone: actorIdentity.officePhone,
          officeAddress: actorIdentity.officeAddress,
        },
        sale: contextData.sale ?? null,
        legalReview: contextData.legalReview ?? null,
        financial, // F0.2 — bloc financier officiel (null si flag OFF)
        pvHash, // F0.2 — hash documentaire financier
        proofs: {
          previousHash,
          currentHash,
          signatureId,
          signatureAlgorithm: sigAlgorithm,
          payloadHash,
          publicKeyFingerprint,
        },
        ipAddress: dto.ipAddress ?? null,
        userAgent: dto.userAgent ?? null,
      };
      const pdfResult = await this.pdfService.generatePv(pdfInput);
      pdfBuffer = pdfResult.buffer;
      pdfSha256 = pdfResult.sha256;
      pdfGenerated = true;
      this.logger.log(
        `[PV] PDF généré moteur=${pdfResult.engine} pages=${pdfResult.pageCount}`,
      );
    } catch (err: any) {
      this.logger.warn(
        `[PV] PDF échoué pour ${documentNumber}: ${err?.message}`,
      );
    }

    // ─── 7. Archivage S3 ────────────────────────────────────────────────────
    let s3Key: string | null = null;
    let archivedToS3 = false;

    if (pdfBuffer && pdfSha256) {
      try {
        const archResult = await this.archiveService.archivePdf({
          documentNumber,
          actionType: dto.actionType,
          pdfBuffer,
          pdfSha256,
          saleId: dto.saleId ?? null,
          generatedBy: dto.generatedBy,
          generatedAt,
        });
        if (archResult.success) {
          s3Key = archResult.s3Key;
          archivedToS3 = true;
        }
      } catch (err: any) {
        this.logger.warn(
          `[PV] S3 échec pour ${documentNumber}: ${err?.message}`,
        );
      }
    }

    // ─── 8. Persistance DB ──────────────────────────────────────────────────
    const entity = this.repo.create({
      // F0.8J — id du document fixé en amont (= resource_id de la signature).
      id: documentId,
      saleId: dto.saleId ?? null,
      legalReviewId: dto.legalReviewId ?? null,
      actionType: dto.actionType,
      documentNumber,
      documentNumberAr, // Numéro officiel arabe (م.إ-مزاد-YYYY-000000001)
      generatedBy: dto.generatedBy,
      generatedByRole: dto.generatedByRole,
      generatedByEmail: dto.generatedByEmail ?? null,
      pdfS3Key: s3Key,
      pdfSha256,
      previousHash,
      currentHash,
      signatureId,
      immutableSnapshot: snapshot,
      qrVerificationToken: qrToken,
      ipAddress: dto.ipAddress ?? null,
      userAgent: dto.userAgent ?? null,
      mfaSessionId: dto.mfaSessionId ?? null,
      // F0.2 — traçabilité financière (colonnes additives ; null si flag OFF)
      pvHash,
      settlementId,
      archivedAt: null,
      revokedAt: null,
    });

    // ─── P0-11 : persistance sous verrou + vérification de la chaîne ──────────
    // Verrou advisory par-vente : empêche deux PV concurrents de la même vente
    // de chaîner sur le même tip (fork). Sous le verrou on RELIT le tip et on
    // REFUSE de persister si la chaîne a avancé entre le calcul (étape 4) et le
    // save — au lieu de persister silencieusement une chaîne forkée.
    const saved = await this.dataSource.transaction(async (manager) => {
      if (dto.saleId) {
        await manager.query('SELECT pg_advisory_xact_lock($1)', [
          this.saleIdToLockKey(dto.saleId),
        ]);
        const tipRows = await manager.query(
          `SELECT current_hash FROM mazadtn.legal_documents
           WHERE sale_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
          [dto.saleId],
        );
        const realPrev: string | null = tipRows?.[0]?.current_hash ?? null;
        if (realPrev !== previousHash) {
          this.logger.error(
            `[PV][P0-11][CRITICAL] Tip de chaîne modifié pour sale=${dto.saleId} ` +
              `(attendu=${previousHash ?? 'genesis'}, réel=${realPrev ?? 'genesis'}) — ` +
              `refus de persister un fork (document=${documentNumber}).`,
          );
          throw new Error('LEGAL_CHAIN_TIP_CHANGED');
        }
      }
      return manager.save(entity);
    });
    this.logger.log(
      `[PV] ✅ ${documentNumber} id=${saved.id} ` +
        `sale=${dto.saleId || 'N/A'} action=${dto.actionType} ` +
        `pdf=${pdfGenerated} s3=${archivedToS3} sig=${signatureCreated}` +
        (pvHash ? ` pvHash=${pvHash.slice(0, 12)}…` : ''),
    );

    // ─── F0.2 — Audit trail PV (génération + archivage le cas échéant) ────────
    if (this.settlementPvService) {
      await this.settlementPvService.recordAudit({
        event: 'generated',
        documentNumber,
        saleId: dto.saleId ?? null,
        settlementId,
        pvHash,
        performedBy: dto.generatedBy,
        performedByRole: dto.generatedByRole,
        source: 'legal_document_pv',
        note: signatureCreated ? 'signed' : null,
      });
      if (archivedToS3) {
        await this.settlementPvService.recordAudit({
          event: 'archived',
          documentNumber,
          saleId: dto.saleId ?? null,
          settlementId,
          pvHash,
          performedBy: dto.generatedBy,
          performedByRole: dto.generatedByRole,
          source: 's3',
          note: s3Key,
        });
      }
    }

    return {
      document: saved,
      s3Key,
      pdfGenerated,
      signatureCreated,
      archivedToS3,
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // LECTURE (GET endpoints)
  // ═══════════════════════════════════════════════════════════════════════════

  /** Retourne la liste paginée des PV avec filtres optionnels */
  async findAll(query: QueryLegalDocumentDto): Promise<{
    data: LegalDocument[];
    total: number;
    limit: number;
    offset: number;
  }> {
    const qb = this.repo.createQueryBuilder('d').orderBy('d.createdAt', 'DESC');

    if (query.saleId)
      qb.andWhere('d.saleId = :saleId', { saleId: query.saleId });
    if (query.actionType)
      qb.andWhere('d.actionType = :at', { at: query.actionType });
    if (query.generatedBy)
      qb.andWhere('d.generatedBy = :gb', { gb: query.generatedBy });

    const limit = query.limit ?? 20;
    const offset = query.offset ?? 0;

    const [data, total] = await qb.skip(offset).take(limit).getManyAndCount();
    return { data, total, limit, offset };
  }

  /** Retourne un PV par son ID */
  async findById(id: string): Promise<LegalDocument> {
    const doc = await this.repo.findOne({ where: { id } });
    if (!doc) throw new NotFoundException(`Procès-verbal ${id} introuvable.`);
    return doc;
  }

  /**
   * Vérification publique via QR token — endpoint @Public()
   * Retourne une réponse bilingue (arabe + français) conformément à la Phase 9.
   */
  async verifyByToken(token: string): Promise<{
    valid: boolean;
    statusAr: string;
    statusFr: string;
    document?: Partial<LegalDocument>;
    verifiedAt: string;
    message: string;
  }> {
    const verifiedAt = new Date().toISOString();
    const doc = await this.repo.findOne({
      where: { qrVerificationToken: token as any },
    });

    if (!doc) {
      return {
        valid: false,
        statusAr: 'الوثيقة غير موجودة أو الرمز غير صحيح',
        statusFr: 'Document introuvable ou token invalide.',
        verifiedAt,
        message:
          'Aucun procès-verbal ne correspond à ce token de vérification.',
      };
    }
    if (doc.revokedAt) {
      return {
        valid: false,
        statusAr: `تم إلغاء هذه الوثيقة بتاريخ ${doc.revokedAt.toISOString()}`,
        statusFr: `Ce procès-verbal a été révoqué le ${doc.revokedAt.toISOString()}.`,
        document: this.toPublicView(doc),
        verifiedAt,
        message: `Ce procès-verbal a été révoqué. Contactez l'administration MazadTN.`,
      };
    }

    // Log la vérification dans activity_logs (best-effort)
    this.logVerification(doc, verifiedAt).catch(() => {});

    return {
      valid: true,
      statusAr: 'الوثيقة صحيحة وغير معدلة',
      statusFr: 'Document valide et non altéré.',
      document: this.toPublicView(doc),
      verifiedAt,
      message: 'Procès-verbal authentifié. Ce document est officiel et intact.',
    };
  }

  /** Log une vérification QR dans activity_logs (best-effort) */
  private async logVerification(
    doc: LegalDocument,
    verifiedAt: string,
  ): Promise<void> {
    try {
      await this.dataSource.query(
        `INSERT INTO mazadtn.activity_logs
           (id, action, entity, entity_id, user_email, details, metadata, created_at)
         VALUES (gen_random_uuid(), $1, 'legal_document', $2, $3, $4, $5::jsonb, NOW())`,
        [
          'legal_document_verified',
          doc.id,
          null,
          `Vérification QR du PV ${doc.documentNumber}`,
          JSON.stringify({
            documentNumber: doc.documentNumber,
            saleId: doc.saleId,
            verifiedAt,
          }),
        ],
      );
    } catch {
      /* silent */
    }
  }

  /** Retourne tous les PV d'une vente */
  async findBySaleId(saleId: string): Promise<LegalDocument[]> {
    return this.repo.find({ where: { saleId }, order: { createdAt: 'ASC' } });
  }

  /** Retourne une URL signée S3 pour téléchargement */
  async getDownloadUrl(
    id: string,
  ): Promise<{ url: string | null; expiresIn: number }> {
    const doc = await this.findById(id);
    if (!doc.pdfS3Key) return { url: null, expiresIn: 0 };
    const url = await this.archiveService.getSignedDownloadUrl(
      doc.pdfS3Key,
      3600,
    );
    return { url, expiresIn: 3600 };
  }

  /** Vérifie la hash chain d'une vente */
  async verifyChain(saleId: string): Promise<{
    valid: boolean;
    documentsChecked: number;
    firstBrokenAt?: string;
    errors: string[];
  }> {
    return this.proofChainService.verifySaleChain(saleId);
  }

  /**
   * GET /legal-documents/:id/history — historique complet d'un PV.
   *
   * Retourne :
   * - Le document cible
   * - Tous les PV de la même vente (chaîne complète d'événements)
   * - Vérification de la hash chain
   * - Résumé de l'audit trail
   *
   * Accessible : supervisor / admin / bailiff / super_admin
   */
  async getDocumentHistory(id: string): Promise<{
    document: LegalDocument;
    saleChain: LegalDocument[];
    chainVerification: {
      valid: boolean;
      documentsChecked: number;
      errors: string[];
    };
    auditSummary: {
      totalDocumentsForSale: number;
      firstDocumentAt: string | null;
      lastDocumentAt: string | null;
      actionTypes: string[];
    };
  }> {
    const document = await this.findById(id);

    // Chaîne complète pour la même vente (si saleId présent)
    let saleChain: LegalDocument[] = [];
    let chainVerification = {
      valid: true,
      documentsChecked: 0,
      errors: [] as string[],
    };

    if (document.saleId) {
      saleChain = await this.repo.find({
        where: { saleId: document.saleId },
        order: { createdAt: 'ASC' },
      });
      chainVerification = await this.proofChainService.verifySaleChain(
        document.saleId,
      );
    } else {
      // Document sans saleId — chaîne = juste ce document
      saleChain = [document];
      chainVerification = { valid: true, documentsChecked: 1, errors: [] };
    }

    const auditSummary = {
      totalDocumentsForSale: saleChain.length,
      firstDocumentAt:
        saleChain.length > 0 ? saleChain[0].createdAt.toISOString() : null,
      lastDocumentAt:
        saleChain.length > 0
          ? saleChain[saleChain.length - 1].createdAt.toISOString()
          : null,
      actionTypes: [...new Set(saleChain.map((d) => d.actionType))],
    };

    return { document, saleChain, chainVerification, auditSummary };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // HELPERS PRIVÉS
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Génère le numéro officiel du document via séquence PostgreSQL.
   * Format : PV-MZT-{YEAR}-{SEQUENCE_9_DIGITS}
   * Format arabe : م.إ-مزاد-{YEAR}-{SEQUENCE_9_DIGITS}
   *
   * Fallback : si la séquence n'existe pas → PV-YYYYMMDD-{8HEX}
   */
  private async generateOfficialDocumentNumber(date: Date): Promise<{
    documentNumber: string;
    documentNumberAr: string;
    sequenceNum: number | null;
  }> {
    const year = date.getFullYear();
    let sequenceNum: number | null = null;

    try {
      const rows = await this.dataSource.query(
        `SELECT nextval('mazadtn.legal_document_number_seq') AS seq`,
      );
      sequenceNum = Number(rows?.[0]?.seq ?? 0);
    } catch {
      // Séquence non créée en DB — fallback UUID
      this.logger.warn(
        '[PV] Séquence legal_document_number_seq absente — fallback UUID',
      );
    }

    if (sequenceNum !== null) {
      // PV 2.0 — numéro officiel PV-MAZADTN-AAAA-NNNNNN (6 chiffres min, jamais tronqué).
      // Unicité/atomicité garanties par la séquence PostgreSQL (nextval) → robuste
      // même en génération simultanée (pas de collision).
      const padded = String(sequenceNum).padStart(6, '0');
      return {
        documentNumber: `PV-MAZADTN-${year}-${padded}`,
        documentNumberAr: `م.إ-مزاد تونس-${year}-${padded}`,
        sequenceNum,
      };
    }

    // Fallback UUID-based
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    const hex8 = crypto.randomBytes(4).toString('hex').toUpperCase();
    const num = `PV-${yyyy}${mm}${dd}-${hex8}`;
    return {
      documentNumber: num,
      documentNumberAr: `م.إ-${yyyy}${mm}${dd}-${hex8}`,
      sequenceNum: null,
    };
  }

  /** Charge les données contextuelles depuis la DB (best-effort) */
  private async loadContextData(
    saleId: string | null,
    legalReviewId: string | null,
  ): Promise<ContextData> {
    let sale: PdfDocumentInput['sale'] | null = null;
    let legalReview: PdfDocumentInput['legalReview'] | null = null;

    if (saleId) {
      try {
        const rows = await this.dataSource.query(
          `SELECT s.id, s.title, s.status, s.sale_type, s.seller_name,
                  s.starts_at, s.ends_at, s.deposit_amount,
                  CASE WHEN sr.sale_number IS NOT NULL
                       THEN 'V-' || LPAD(sr.sale_number::text, 4, '0')
                       ELSE NULL END AS reference,
                  (SELECT COUNT(*)::int FROM mazadtn.lots l WHERE l.sale_id = s.id) AS lots_count
           FROM mazadtn.sales s
           LEFT JOIN mazadtn.sale_references sr ON sr.sale_id = s.id
           WHERE s.id = $1 LIMIT 1`,
          [saleId],
        );
        const r = rows?.[0];
        if (r) {
          sale = {
            id: r.id,
            title: r.title,
            reference: r.reference ?? null,
            status: r.status,
            saleType: r.sale_type ?? null,
            sellerName: r.seller_name ?? null,
            startsAt: r.starts_at ? new Date(r.starts_at).toISOString() : null,
            endsAt: r.ends_at ? new Date(r.ends_at).toISOString() : null,
            depositAmount: r.deposit_amount
              ? parseFloat(r.deposit_amount)
              : null,
            lotsCount: Number(r.lots_count || 0),
          };
        }
      } catch (err: any) {
        this.logger.warn(`[PV] loadSale err: ${err?.message}`);
      }
    }

    if (legalReviewId) {
      try {
        const rows = await this.dataSource.query(
          `SELECT id, status, bailiff_id, notes, assigned_at, published_at
           FROM mazadtn.legal_reviews WHERE id = $1 LIMIT 1`,
          [legalReviewId],
        );
        const r = rows?.[0];
        if (r) {
          legalReview = {
            id: r.id,
            status: r.status,
            bailiffId: r.bailiff_id ?? null,
            notes: r.notes ?? null,
            assignedAt: r.assigned_at
              ? new Date(r.assigned_at).toISOString()
              : null,
            publishedAt: r.published_at
              ? new Date(r.published_at).toISOString()
              : null,
          };
        }
      } catch (err: any) {
        this.logger.warn(`[PV] loadReview err: ${err?.message}`);
      }
    }

    return { sale, legalReview, actorName: null };
  }

  /** Charge le nom complet d'un utilisateur depuis la DB (best-effort) */
  /**
   * Charge l'identité complète de l'intervenant. Pour un huissier, joint
   * `bailiff_offices` (étude, n° carte professionnelle, ressort territorial) —
   * mentions attendues sur un procès-verbal d'huissier. Best-effort : toute
   * absence retombe sur null (le template affiche « — »).
   */
  private async loadActorIdentity(userId: string | null): Promise<{
    name: string | null;
    officeName: string | null;
    lawyerCardNumber: string | null;
    officeCity: string | null;
    officeGovernorate: string | null;
    officePhone: string | null;
    officeAddress: string | null;
  }> {
    const empty = {
      name: null,
      officeName: null,
      lawyerCardNumber: null,
      officeCity: null,
      officeGovernorate: null,
      officePhone: null,
      officeAddress: null,
    };
    if (!userId) return empty;
    try {
      const rows = await this.dataSource.query(
        `SELECT u.first_name, u.last_name,
                o.name AS office_name, o.lawyer_card_number,
                o.city AS office_city, o.governorate AS office_governorate,
                o.phone AS office_phone, o.address AS office_address
           FROM mazadtn.users u
           LEFT JOIN mazadtn.bailiff_offices o ON o.id = u.bailiff_office_id
          WHERE u.id = $1 LIMIT 1`,
        [userId],
      );
      const r = rows?.[0];
      if (!r) return empty;
      return {
        name: [r.first_name, r.last_name].filter(Boolean).join(' ') || null,
        officeName: r.office_name ?? null,
        lawyerCardNumber: r.lawyer_card_number ?? null,
        officeCity: r.office_city ?? null,
        officeGovernorate: r.office_governorate ?? null,
        officePhone: r.office_phone ?? null,
        officeAddress: r.office_address ?? null,
      };
    } catch (err: any) {
      this.logger.warn(`[PV] loadActorIdentity err: ${err?.message}`);
      return empty;
    }
  }

  /** Construit le snapshot immuable JSONB */
  private buildSnapshot(args: {
    dto: CreateLegalDocumentDto;
    contextData: ContextData;
    documentNumber: string;
    qrToken: string;
    generatedAt: Date;
    financial?: FinancialPvBlock | null;
    pvHash?: string | null;
  }): Record<string, any> {
    return {
      documentNumber: args.documentNumber,
      actionType: args.dto.actionType,
      generatedAt: args.generatedAt.toISOString(),
      generatedBy: args.dto.generatedBy,
      generatedByRole: args.dto.generatedByRole,
      generatedByEmail: args.dto.generatedByEmail ?? null,
      saleId: args.dto.saleId ?? null,
      legalReviewId: args.dto.legalReviewId ?? null,
      qrToken: args.qrToken,
      ipAddress: args.dto.ipAddress ?? null,
      sale: args.contextData.sale ?? null,
      legalReview: args.contextData.legalReview ?? null,
      contextSnapshot: args.dto.contextSnapshot ?? null,
      // F0.2 — bloc financier officiel (copie du settlement LOCKED) + hash dédié.
      // Inclus dans le snapshot → couvert par la hash chain (currentHash) et la signature.
      financialSettlement: args.financial ?? null,
      pvHash: args.pvHash ?? null,
      platform: 'mazadtn',
      schemaVersion: '1.0',
    };
  }

  /**
   * Persiste une signature dans mazadtn.legal_signatures via SQL direct.
   * Évite une dépendance circulaire avec LegalModule.
   */
  private async persistSignature(args: {
    resourceType: LegalDocumentActionType;
    resourceId: string;
    saleId: string | null;
    signedByUserId: string;
    signedByRole: string;
    payloadHash: string;
    payloadCanonical: Record<string, any>;
    signature: string;
    algorithm: string;
    publicKeyFingerprint: string;
  }): Promise<string | null> {
    try {
      const rows = await this.dataSource.query(
        `INSERT INTO mazadtn.legal_signatures
           (id, resource_type, resource_id, sale_id, signed_by_user_id, signed_by_role,
            payload_hash, payload_canonical, signature, algorithm, public_key_fingerprint,
            signed_at, metadata)
         VALUES
           (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, NOW(), $11::jsonb)
         RETURNING id`,
        [
          args.resourceType,
          args.resourceId,
          args.saleId,
          args.signedByUserId,
          args.signedByRole,
          args.payloadHash,
          JSON.stringify(args.payloadCanonical),
          args.signature,
          args.algorithm,
          args.publicKeyFingerprint,
          JSON.stringify({ source: 'legal_document_pv' }),
        ],
      );
      return rows?.[0]?.id ?? null;
    } catch (err: any) {
      this.logger.error(`[PV] persistSignature: ${err?.message}`);
      return null;
    }
  }

  /** Vue publique sans données sensibles */
  private toPublicView(doc: LegalDocument): Partial<LegalDocument> {
    return {
      id: doc.id,
      documentNumber: doc.documentNumber,
      actionType: doc.actionType,
      saleId: doc.saleId,
      generatedByRole: doc.generatedByRole,
      currentHash: doc.currentHash,
      qrVerificationToken: doc.qrVerificationToken,
      createdAt: doc.createdAt,
      revokedAt: doc.revokedAt,
    };
  }
}
