import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { CancellationRequest } from './entities/cancellation-request.entity';
import { LegalDocumentService } from '../legal-documents/services/legal-document.service';
import { CreateLegalDocumentDto } from '../legal-documents/dto/create-legal-document.dto';
import { BillingService } from '../bailiff-billing/services/billing.service';
import { BailiffInvoiceType } from '../bailiff-billing/enums/billing.enums';
import { RequestCancellationDto } from './dto/request-cancellation.dto';
import { RejectCancellationDto, BailiffApproveCancellationDto } from './dto/reject-cancellation.dto';
import { ForceCancelDto } from './dto/force-cancel.dto';
import {
  ACTIVE_CANCELLATION_STATUSES,
  ADMIN_OR_SUPERVISOR_ROLES,
  ADMIN_ROLES,
  AUDIT_ACTIONS,
  AuditSeverity,
  BAILIFF_ROLES,
  BailiffDecision,
  CancellationCategory,
  CancellationEntityType,
  CancellationStatus,
  RefundStatus,
  SUPER_ADMIN_ROLE,
} from './enums/cancellation.enums';
import {
  AuditContext,
  sha256Hex,
  snapshotLot,
  snapshotSale,
} from './helpers/audit-snapshot.helper';

interface ActorContext {
  sub: string;
  role: string;
  email?: string;
  full_name?: string;
}

interface RequestCancellationParams {
  entityType: CancellationEntityType;
  entityId: string;
  actor: ActorContext;
  dto: RequestCancellationDto;
  auditContext: AuditContext;
  isBailiffFlow?: boolean;
}

interface DecideCancellationParams {
  requestId: string;
  actor: ActorContext;
  auditContext: AuditContext;
  decisionReason?: string;
}

interface ForceCancelParams {
  entityType: CancellationEntityType;
  entityId: string;
  actor: ActorContext;
  dto: ForceCancelDto;
  auditContext: AuditContext;
}

@Injectable()
export class CancellationsService {
  private readonly logger = new Logger(CancellationsService.name);

  constructor(
    @InjectRepository(CancellationRequest)
    private readonly cancellationRepo: Repository<CancellationRequest>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    /**
     * Sprint legal-documents (2026-05-27) : @Optional() pour rétrocompat tests unitaires.
     * En production CancellationsModule importe LegalDocumentsModule → toujours injecté.
     */
    @Optional()
    private readonly legalDocumentService?: LegalDocumentService,
    /**
     * Sprint Facturation Huissier (2026-06) : @Optional() (rétrocompat tests).
     * Fire-and-forget + gate BAILIFF_BILLING_ENABLED → ne bloque jamais l'annulation.
     */
    @Optional()
    private readonly billingService?: BillingService,
  ) {}

  /**
   * Sprint legal-documents — Déclenche la génération d'un PV en fire-and-forget.
   *
   * RÈGLE ABSOLUE : ne jamais await ce call, ne jamais bloquer le workflow.
   * Si LEGAL_DOCUMENTS_ENABLED=false → LegalDocumentService.generatePv() retourne null silencieusement.
   * Si LegalDocumentService absent (test unitaire) → log warn et return.
   */
  private generatePvFireAndForget(dto: CreateLegalDocumentDto): void {
    if (!this.legalDocumentService) {
      this.logger.warn('[PV] LegalDocumentService non injecté — PV ignoré');
      return;
    }
    const saleId = dto.saleId ?? 'unknown';
    const actionType = dto.actionType;
    this.legalDocumentService.generatePv(dto).catch((error: any) => {
      this.logger.error('LEGAL_DOCUMENT_GENERATION_FAILED', {
        saleId,
        actionType,
        error: error?.message,
      });
    });
  }

  // ====================================================================
  // PUBLIC API
  // ====================================================================

  /**
   * Crée une demande d'annulation pour une vente ou un lot.
   * - Transaction PostgreSQL + advisory lock sur l'entité.
   * - Garantit qu'une seule demande active existe à la fois.
   * - Passe l'entité immédiatement en FROZEN, puis CANCELLATION_PENDING / BAILIFF_PENDING.
   * - Snapshot avant + hash d'intégrité.
   * - Active déjà LEGAL_DISPUTE_REQUIRED si paiement/livraison/adjudication détectés.
   */
  async requestCancellation(params: RequestCancellationParams): Promise<CancellationRequest> {
    const { entityType, entityId, actor, dto, auditContext, isBailiffFlow } = params;

    if (!entityId) throw new BadRequestException('Identifiant entité manquant.');
    if (!dto?.reason || !dto?.category)
      throw new BadRequestException('Motif et catégorie obligatoires.');

    return this.runInTransactionWithLock(entityType, entityId, async (em) => {
      // Vérifier qu'aucune demande active n'existe déjà
      await this.assertNoActiveCancellation(em, entityType, entityId);

      // Charger l'entité + vérifier l'éligibilité
      const entity = await this.loadEntity(em, entityType, entityId);
      const currentStatus = String(entity.status || '').toLowerCase();

      this.assertCancellable(entityType, currentStatus);

      // Détecter les conditions juridiques (paiement, livraison, adjudication)
      const legalCheck = await this.detectLegalConditions(em, entityType, entityId, entity);

      // Déterminer le workflow
      const requiresBailiffApproval = legalCheck.hasBids || legalCheck.legalLock;
      const targetStatus = legalCheck.legalLock
        ? 'legal_dispute_required'
        : 'frozen';
      const newRequestStatus = legalCheck.legalLock
        ? CancellationStatus.LEGAL_DISPUTE_REQUIRED
        : requiresBailiffApproval
          ? CancellationStatus.BAILIFF_PENDING
          : CancellationStatus.REQUESTED;

      // Snapshot AVANT
      const snapshotBefore =
        entityType === CancellationEntityType.SALE
          ? snapshotSale(entity)
          : snapshotLot(entity);

      // Mettre l'entité en FROZEN (ou LEGAL_DISPUTE_REQUIRED)
      await this.updateEntityStatus(em, entityType, entityId, targetStatus);

      // Créer la demande
      const requestRow = em.create(CancellationRequest, {
        entityType: entityType === CancellationEntityType.SALE ? 'SALE' : 'LOT',
        entityId,
        saleId: entityType === CancellationEntityType.SALE ? entityId : entity.saleId,
        lotId: entityType === CancellationEntityType.LOT ? entityId : null,
        requestedByUserId: actor.sub,
        requestedByRole: actor.role,
        reason: dto.reason,
        category: dto.category,
        status: newRequestStatus,
        requiresBailiffApproval,
        previousStatus: currentStatus,
        newStatus: targetStatus,
        refundRequired: legalCheck.hasPayment,
        refundStatus: legalCheck.hasPayment ? RefundStatus.REVIEW_REQUIRED : RefundStatus.NONE,
        snapshotBefore,
      } as Partial<CancellationRequest>);

      // Hash d'intégrité
      requestRow.integrityHash = sha256Hex({
        entityType: requestRow.entityType,
        entityId: requestRow.entityId,
        requestedByUserId: requestRow.requestedByUserId,
        reason: requestRow.reason,
        category: requestRow.category,
        previousStatus: requestRow.previousStatus,
        newStatus: requestRow.newStatus,
        snapshotBefore: requestRow.snapshotBefore,
        createdAt: new Date().toISOString(),
      });

      const saved = await em.save(CancellationRequest, requestRow);

      // Audit logs
      await this.writeAuditLog(em, {
        action:
          entityType === CancellationEntityType.SALE
            ? AUDIT_ACTIONS.SALE_CANCELLATION_REQUESTED
            : AUDIT_ACTIONS.LOT_CANCELLATION_REQUESTED,
        entity: entityType === CancellationEntityType.SALE ? 'sale' : 'lot',
        entityId,
        actor,
        details: `Demande d'annulation : ${dto.reason}`,
        category: dto.category,
        previousStatus: currentStatus,
        newStatus: targetStatus,
        snapshotBefore,
        snapshotAfter: null,
        integrityHash: saved.integrityHash,
        auditContext,
        severity: legalCheck.legalLock ? AuditSeverity.CRITICAL : AuditSeverity.WARNING,
      });

      // Audit complémentaire FROZEN ou LEGAL_DISPUTE
      const frozenAction =
        entityType === CancellationEntityType.SALE
          ? isBailiffFlow
            ? AUDIT_ACTIONS.BAILIFF_SALE_FROZEN
            : AUDIT_ACTIONS.SALE_FROZEN
          : AUDIT_ACTIONS.LOT_FROZEN;

      await this.writeAuditLog(em, {
        action: legalCheck.legalLock
          ? AUDIT_ACTIONS.LEGAL_DISPUTE_REQUIRED
          : frozenAction,
        entity: entityType === CancellationEntityType.SALE ? 'sale' : 'lot',
        entityId,
        actor,
        details: legalCheck.legalLock
          ? 'Litige juridique ouvert (paiement/livraison/adjudication détectés)'
          : 'Entité gelée (FROZEN) — enchères suspendues',
        category: dto.category,
        previousStatus: currentStatus,
        newStatus: targetStatus,
        snapshotBefore: null,
        snapshotAfter: null,
        integrityHash: null,
        auditContext,
        severity: legalCheck.legalLock ? AuditSeverity.CRITICAL : AuditSeverity.WARNING,
      });

      if (legalCheck.hasPayment) {
        await this.writeAuditLog(em, {
          action: AUDIT_ACTIONS.PAYMENT_REVIEW_REQUIRED,
          entity: 'payment',
          entityId,
          actor,
          details: 'Paiement existant détecté — review manuel requis avant tout remboursement.',
          category: dto.category,
          previousStatus: null,
          newStatus: 'REVIEW_REQUIRED',
          snapshotBefore: null,
          snapshotAfter: null,
          integrityHash: null,
          auditContext,
          severity: AuditSeverity.CRITICAL,
        });
      }

      return saved;
    });
  }

  /**
   * Approuve une demande (admin/superviseur).
   * - Si une décision huissier est requise et non enregistrée → 403.
   * - Passe l'entité en CANCELLED (ou LEGAL_DISPUTE_REQUIRED si bloquant).
   * - Snapshot après + hash.
   */
  async approveCancellation(params: DecideCancellationParams): Promise<CancellationRequest> {
    const { requestId, actor, auditContext, decisionReason } = params;

    if (!ADMIN_ROLES.includes(actor.role) && actor.role !== SUPER_ADMIN_ROLE) {
      throw new ForbiddenException('Approbation réservée admin/superviseur/super-admin.');
    }

    return this.dataSource.transaction(async (em) => {
      const request = await em.findOne(CancellationRequest, { where: { id: requestId } });
      if (!request) throw new NotFoundException('Demande d\'annulation introuvable.');

      if (!ACTIVE_CANCELLATION_STATUSES.includes(request.status)) {
        throw new ConflictException(
          `Cette demande est déjà finalisée (statut: ${request.status}).`,
        );
      }

      if (request.requiresBailiffApproval && request.bailiffDecision !== BailiffDecision.APPROVED) {
        throw new ForbiddenException(
          'Validation huissier requise avant approbation finale (sauf SUPER_ADMIN).',
        );
      }

      // Lock l'entité
      await this.acquireAdvisoryLock(
        em,
        request.entityType as CancellationEntityType,
        request.entityId,
      );

      // Recharger l'entité
      const entity = await this.loadEntity(
        em,
        request.entityType as CancellationEntityType,
        request.entityId,
      );

      const previousStatus = String(entity.status || '').toLowerCase();
      const targetStatus = 'cancelled';

      await this.updateEntityStatus(
        em,
        request.entityType as CancellationEntityType,
        request.entityId,
        targetStatus,
      );

      // Si c'est une vente : passer en cascade les lots annulables
      if (request.entityType === 'SALE') {
        await this.cascadeCancelLots(em, request.entityId, actor, auditContext);
      }

      // Snapshot après
      const reloaded = await this.loadEntity(
        em,
        request.entityType as CancellationEntityType,
        request.entityId,
      );
      const snapshotAfter =
        request.entityType === 'SALE' ? snapshotSale(reloaded) : snapshotLot(reloaded);

      request.status = CancellationStatus.APPROVED;
      request.approvedByUserId = actor.sub;
      request.approvedAt = new Date();
      request.newStatus = targetStatus;
      request.snapshotAfter = snapshotAfter;
      request.integrityHash = sha256Hex({
        prevHash: request.integrityHash,
        approvedBy: actor.sub,
        approvedAt: request.approvedAt.toISOString(),
        snapshotAfter,
      });

      const saved = await em.save(CancellationRequest, request);

      await this.writeAuditLog(em, {
        action:
          request.entityType === 'SALE'
            ? AUDIT_ACTIONS.SALE_CANCELLATION_APPROVED
            : AUDIT_ACTIONS.LOT_CANCELLATION_APPROVED,
        entity: request.entityType.toLowerCase(),
        entityId: request.entityId,
        actor,
        details: decisionReason || 'Annulation approuvée et exécutée.',
        category: request.category,
        previousStatus,
        newStatus: targetStatus,
        snapshotBefore: request.snapshotBefore,
        snapshotAfter,
        integrityHash: saved.integrityHash,
        auditContext,
        severity: AuditSeverity.CRITICAL,
      });

      // Audit complémentaire : SALE_CANCELLED / LOT_CANCELLED
      await this.writeAuditLog(em, {
        action:
          request.entityType === 'SALE'
            ? AUDIT_ACTIONS.SALE_CANCELLED
            : AUDIT_ACTIONS.LOT_CANCELLED,
        entity: request.entityType.toLowerCase(),
        entityId: request.entityId,
        actor,
        details: 'Statut final CANCELLED enregistré.',
        category: request.category,
        previousStatus,
        newStatus: targetStatus,
        snapshotBefore: null,
        snapshotAfter: null,
        integrityHash: null,
        auditContext,
        severity: AuditSeverity.CRITICAL,
      });

      // Sprint legal-documents : PV Approbation Annulation (fire-and-forget)
      // Exécuté hors transaction — ne bloque PAS le commit
      this.generatePvFireAndForget({
        actionType: 'cancellation_approved',
        saleId: request.saleId ?? request.entityId,
        generatedBy: actor.sub ?? actor.email ?? 'system',
        generatedByRole: actor.role ?? 'admin',
        generatedByEmail: actor.email ?? null,
        contextSnapshot: {
          requestId: request.id,
          entityType: request.entityType,
          entityId: request.entityId,
          decisionReason: decisionReason ?? null,
        },
      });

      return saved;
    });
  }

  /**
   * Rejette une demande (admin/superviseur).
   * - Restaure le statut précédent si l'entité est encore en FROZEN/CANCELLATION_PENDING.
   * - Ne restaure pas si LEGAL_DISPUTE_REQUIRED.
   */
  async rejectCancellation(
    requestId: string,
    dto: RejectCancellationDto,
    actor: ActorContext,
    auditContext: AuditContext,
  ): Promise<CancellationRequest> {
    if (!ADMIN_ROLES.includes(actor.role) && actor.role !== SUPER_ADMIN_ROLE) {
      throw new ForbiddenException('Rejet réservé admin/superviseur/super-admin.');
    }

    return this.dataSource.transaction(async (em) => {
      const request = await em.findOne(CancellationRequest, { where: { id: requestId } });
      if (!request) throw new NotFoundException('Demande introuvable.');

      if (!ACTIVE_CANCELLATION_STATUSES.includes(request.status)) {
        throw new ConflictException(`Demande déjà finalisée (${request.status}).`);
      }

      await this.acquireAdvisoryLock(
        em,
        request.entityType as CancellationEntityType,
        request.entityId,
      );

      const entity = await this.loadEntity(
        em,
        request.entityType as CancellationEntityType,
        request.entityId,
      );
      const currentStatus = String(entity.status || '').toLowerCase();

      // Restaurer le statut précédent uniquement si on était en FROZEN/CANCELLATION_PENDING
      // (jamais si LEGAL_DISPUTE_REQUIRED — ce statut nécessite résolution manuelle)
      const restorable =
        currentStatus === 'frozen' || currentStatus === 'cancellation_pending';
      const restoredStatus = restorable
        ? request.previousStatus || 'active'
        : currentStatus;

      if (restorable && restoredStatus !== currentStatus) {
        await this.updateEntityStatus(
          em,
          request.entityType as CancellationEntityType,
          request.entityId,
          restoredStatus,
        );
      }

      const reloaded = await this.loadEntity(
        em,
        request.entityType as CancellationEntityType,
        request.entityId,
      );
      const snapshotAfter =
        request.entityType === 'SALE' ? snapshotSale(reloaded) : snapshotLot(reloaded);

      request.status = CancellationStatus.REJECTED;
      request.rejectedByUserId = actor.sub;
      request.rejectedAt = new Date();
      request.rejectionReason = dto.reason;
      request.newStatus = restoredStatus;
      request.snapshotAfter = snapshotAfter;
      request.integrityHash = sha256Hex({
        prevHash: request.integrityHash,
        rejectedBy: actor.sub,
        rejectedAt: request.rejectedAt.toISOString(),
        rejectionReason: dto.reason,
        snapshotAfter,
      });

      const saved = await em.save(CancellationRequest, request);

      await this.writeAuditLog(em, {
        action:
          request.entityType === 'SALE'
            ? AUDIT_ACTIONS.SALE_CANCELLATION_REJECTED
            : AUDIT_ACTIONS.LOT_CANCELLATION_REJECTED,
        entity: request.entityType.toLowerCase(),
        entityId: request.entityId,
        actor,
        details: dto.reason,
        category: request.category,
        previousStatus: currentStatus,
        newStatus: restoredStatus,
        snapshotBefore: request.snapshotBefore,
        snapshotAfter,
        integrityHash: saved.integrityHash,
        auditContext,
        severity: AuditSeverity.WARNING,
      });

      // Sprint legal-documents : PV Rejet Annulation (fire-and-forget)
      this.generatePvFireAndForget({
        actionType: 'cancellation_rejected',
        saleId: request.saleId ?? request.entityId,
        generatedBy: actor.sub ?? actor.email ?? 'system',
        generatedByRole: actor.role ?? 'admin',
        generatedByEmail: actor.email ?? null,
        contextSnapshot: {
          requestId: request.id,
          entityType: request.entityType,
          entityId: request.entityId,
          rejectionReason: dto.reason,
        },
      });

      return saved;
    });
  }

  /**
   * Décision huissier (APPROVE ou REJECT) sur une demande BAILIFF_PENDING.
   */
  async bailiffDecide(
    requestId: string,
    decision: BailiffDecision,
    actor: ActorContext,
    auditContext: AuditContext,
    body?: BailiffApproveCancellationDto | RejectCancellationDto,
  ): Promise<CancellationRequest> {
    if (!BAILIFF_ROLES.includes(actor.role) && actor.role !== SUPER_ADMIN_ROLE) {
      throw new ForbiddenException('Décision huissier réservée aux huissiers.');
    }

    return this.dataSource.transaction(async (em) => {
      const request = await em.findOne(CancellationRequest, { where: { id: requestId } });
      if (!request) throw new NotFoundException('Demande introuvable.');

      if (request.status !== CancellationStatus.BAILIFF_PENDING) {
        throw new ConflictException(
          `Cette demande n'attend pas de décision huissier (statut: ${request.status}).`,
        );
      }

      if (request.bailiffDecision) {
        throw new ConflictException('Une décision huissier a déjà été enregistrée.');
      }

      // P1-FIX (2026-05-25): Contrôle d'appartenance obligatoire pour les huissiers.
      // Faille S01 (audit 2026-05-25) : sans ce check, n'importe quel huissier pouvait
      // approuver/rejeter la demande d'annulation de n'importe quelle vente, ouvrant
      // la porte au favoritisme (fraude F01 — Huissier A décide sur vente de Huissier B).
      // Un huissier doit être soit l'huissier assigné à la vente, soit son créateur.
      // SUPER_ADMIN est exempté (rôle cross-entités par design).
      if (BAILIFF_ROLES.includes(actor.role)) {
        const actorId = String(actor.sub || '');
        let saleIdForCheck: string | null = null;

        if (String(request.entityType).toUpperCase() === 'SALE') {
          saleIdForCheck = request.entityId;
        } else if (String(request.entityType).toUpperCase() === 'LOT') {
          const lotRows = await em.query(
            `SELECT sale_id FROM mazadtn.lots WHERE id = $1 LIMIT 1`,
            [request.entityId],
          );
          saleIdForCheck = lotRows?.[0]?.sale_id || null;
        }

        if (saleIdForCheck && actorId) {
          const saleRows = await em.query(
            `SELECT assigned_bailiff_id, created_by FROM mazadtn.sales WHERE id = $1 LIMIT 1`,
            [saleIdForCheck],
          );
          const saleInfo = saleRows?.[0];
          if (
            !saleInfo ||
            (saleInfo.assigned_bailiff_id !== actorId && saleInfo.created_by !== actorId)
          ) {
            throw new ForbiddenException(
              "Accès refusé : vous n'êtes pas l'huissier assigné à cette vente.",
            );
          }
        }
      }

      await this.acquireAdvisoryLock(
        em,
        request.entityType as CancellationEntityType,
        request.entityId,
      );

      request.bailiffDecision = decision;
      request.bailiffDecisionBy = actor.sub;
      request.bailiffDecisionAt = new Date();
      request.bailiffDecisionReason = body?.['reason'] || body?.['decisionReason'] || null;

      if (decision === BailiffDecision.APPROVED) {
        // Passe en CANCELLATION_PENDING pour validation admin finale
        request.status = CancellationStatus.CANCELLATION_PENDING;
        // L'entité passe en cancellation_pending pour signaler la phase finale
        await this.updateEntityStatus(
          em,
          request.entityType as CancellationEntityType,
          request.entityId,
          'cancellation_pending',
        );
      } else {
        // Rejet huissier — demande clôturée REJECTED, entité restaurée
        request.status = CancellationStatus.REJECTED;
        request.rejectedByUserId = actor.sub;
        request.rejectedAt = new Date();
        request.rejectionReason = body?.['reason'] || 'Rejet huissier';

        const entity = await this.loadEntity(
          em,
          request.entityType as CancellationEntityType,
          request.entityId,
        );
        const currentStatus = String(entity.status || '').toLowerCase();
        if (currentStatus === 'frozen' || currentStatus === 'cancellation_pending') {
          await this.updateEntityStatus(
            em,
            request.entityType as CancellationEntityType,
            request.entityId,
            request.previousStatus || 'active',
          );
        }
      }

      request.integrityHash = sha256Hex({
        prevHash: request.integrityHash,
        bailiffDecision: decision,
        bailiffDecisionBy: actor.sub,
        bailiffDecisionAt: request.bailiffDecisionAt.toISOString(),
      });

      const saved = await em.save(CancellationRequest, request);

      await this.writeAuditLog(em, {
        action:
          decision === BailiffDecision.APPROVED
            ? AUDIT_ACTIONS.BAILIFF_CANCELLATION_APPROVED
            : AUDIT_ACTIONS.BAILIFF_CANCELLATION_REJECTED,
        entity: request.entityType.toLowerCase(),
        entityId: request.entityId,
        actor,
        details: request.bailiffDecisionReason || `Décision huissier : ${decision}`,
        category: request.category,
        previousStatus: 'frozen',
        newStatus: decision === BailiffDecision.APPROVED ? 'cancellation_pending' : 'restored',
        snapshotBefore: null,
        snapshotAfter: null,
        integrityHash: saved.integrityHash,
        auditContext,
        severity: AuditSeverity.CRITICAL,
      });

      // Sprint legal-documents : PV Décision Huissier (fire-and-forget)
      this.generatePvFireAndForget({
        actionType: 'bailiff_decision',
        saleId: request.saleId ?? request.entityId,
        generatedBy: actor.sub ?? actor.email ?? 'system',
        generatedByRole: actor.role ?? 'bailiff',
        generatedByEmail: actor.email ?? null,
        contextSnapshot: {
          requestId: request.id,
          entityType: request.entityType,
          entityId: request.entityId,
          decision,
          decisionReason: request.bailiffDecisionReason ?? null,
        },
      });

      // Sprint Facturation Huissier : honoraires revue d'annulation (fire-and-forget)
      this.billingService?.emitForEventFireAndForget({
        invoiceType: BailiffInvoiceType.CANCELLATION_REVIEW,
        saleId: request.saleId ?? request.entityId,
        bailiffId: actor.sub ?? '',
        actorId: actor.sub ?? null,
        actorRole: actor.role ?? null,
        actorEmail: actor.email ?? null,
        metadata: { requestId: request.id, decision },
      });

      return saved;
    });
  }

  /**
   * FORCE_CANCEL — SUPER_ADMIN uniquement.
   * Bypass le workflow huissier, annule immédiatement.
   */
  async forceCancel(params: ForceCancelParams): Promise<CancellationRequest> {
    const { entityType, entityId, actor, dto, auditContext } = params;

    if (actor.role !== SUPER_ADMIN_ROLE) {
      throw new ForbiddenException('FORCE_CANCEL réservé SUPER_ADMIN.');
    }

    if (!dto.confirmCritical) {
      throw new BadRequestException(
        'confirmCritical doit être true (double-confirmation requise).',
      );
    }

    return this.runInTransactionWithLock(entityType, entityId, async (em) => {
      const entity = await this.loadEntity(em, entityType, entityId);
      const previousStatus = String(entity.status || '').toLowerCase();
      const snapshotBefore =
        entityType === CancellationEntityType.SALE ? snapshotSale(entity) : snapshotLot(entity);

      await this.updateEntityStatus(em, entityType, entityId, 'cancelled');

      if (entityType === CancellationEntityType.SALE) {
        await this.cascadeCancelLots(em, entityId, actor, auditContext);
      }

      const reloaded = await this.loadEntity(em, entityType, entityId);
      const snapshotAfter =
        entityType === CancellationEntityType.SALE ? snapshotSale(reloaded) : snapshotLot(reloaded);

      const request = em.create(CancellationRequest, {
        entityType: entityType === CancellationEntityType.SALE ? 'SALE' : 'LOT',
        entityId,
        saleId: entityType === CancellationEntityType.SALE ? entityId : entity.saleId,
        lotId: entityType === CancellationEntityType.LOT ? entityId : null,
        requestedByUserId: actor.sub,
        requestedByRole: actor.role,
        reason: dto.reason,
        category: dto.category,
        status: CancellationStatus.APPROVED,
        requiresBailiffApproval: false,
        previousStatus,
        newStatus: 'cancelled',
        isForceCancel: true,
        forceCancelJustification: dto.justification,
        approvedByUserId: actor.sub,
        approvedAt: new Date(),
        snapshotBefore,
        snapshotAfter,
      } as Partial<CancellationRequest>);

      request.integrityHash = sha256Hex({
        force: true,
        requestedByUserId: request.requestedByUserId,
        reason: request.reason,
        justification: request.forceCancelJustification,
        snapshotBefore,
        snapshotAfter,
        approvedAt: request.approvedAt!.toISOString(),
      });

      const saved = await em.save(CancellationRequest, request);

      await this.writeAuditLog(em, {
        action: AUDIT_ACTIONS.FORCE_CANCEL_REQUESTED,
        entity: entityType.toLowerCase(),
        entityId,
        actor,
        details: `FORCE_CANCEL requested: ${dto.reason}`,
        category: dto.category,
        previousStatus,
        newStatus: 'cancelled',
        snapshotBefore,
        snapshotAfter: null,
        integrityHash: saved.integrityHash,
        auditContext,
        severity: AuditSeverity.CRITICAL,
      });

      await this.writeAuditLog(em, {
        action: AUDIT_ACTIONS.FORCE_CANCEL_EXECUTED,
        entity: entityType.toLowerCase(),
        entityId,
        actor,
        details: dto.justification,
        category: dto.category,
        previousStatus,
        newStatus: 'cancelled',
        snapshotBefore: null,
        snapshotAfter,
        integrityHash: saved.integrityHash,
        auditContext,
        severity: AuditSeverity.CRITICAL,
      });

      return saved;
    });
  }

  /**
   * Liste les demandes (admin / supervisor / bailiff selon scope).
   */
  async listPending(role: string, userId: string): Promise<CancellationRequest[]> {
    const qb = this.cancellationRepo.createQueryBuilder('cr');

    // Admin / super_admin / supervisor : vue globale des demandes actives.
    // Le superviseur est autorisé au même titre que l'admin sur cet endpoint
    // (cf. @Roles du controller + endpoint de détail findById non scopé) ;
    // sans ce cas il tombait dans le `else` → `1=0` → toujours [] malgré l'autorisation.
    if (ADMIN_OR_SUPERVISOR_ROLES.includes(role) || role === SUPER_ADMIN_ROLE) {
      qb.where('cr.status IN (:...statuses)', { statuses: ACTIVE_CANCELLATION_STATUSES });
    } else if (BAILIFF_ROLES.includes(role)) {
      qb.where('cr.status = :st', { st: CancellationStatus.BAILIFF_PENDING });
      // Note : le filtre par bureau huissier est appliqué au niveau du controller
      // (via BailiffGuard) ou en aval — pour MVP on retourne tout BAILIFF_PENDING.
    } else {
      qb.where('1=0'); // pas autorisé
    }

    return qb.orderBy('cr.createdAt', 'DESC').limit(500).getMany();
  }

  async findById(id: string): Promise<CancellationRequest | null> {
    return this.cancellationRepo.findOne({ where: { id } });
  }

  /**
   * Helper public utilisé par BidsService : vérifier si une entité est bloquée
   * par une demande d'annulation active.
   */
  async hasActiveCancellation(
    entityType: CancellationEntityType,
    entityId: string,
  ): Promise<boolean> {
    const count = await this.cancellationRepo
      .createQueryBuilder('cr')
      .where('cr.entityType = :t', {
        t: entityType === CancellationEntityType.SALE ? 'SALE' : 'LOT',
      })
      .andWhere('cr.entityId = :id', { id: entityId })
      .andWhere('cr.status IN (:...statuses)', { statuses: ACTIVE_CANCELLATION_STATUSES })
      .getCount();
    return count > 0;
  }

  // ====================================================================
  // PRIVATE HELPERS
  // ====================================================================

  /**
   * Exécute le callback dans une transaction PostgreSQL avec advisory lock
   * sur l'entité ciblée (clé : entityType:entityId).
   */
  private async runInTransactionWithLock<T>(
    entityType: CancellationEntityType,
    entityId: string,
    fn: (em: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (em) => {
      await this.acquireAdvisoryLock(em, entityType, entityId);
      return fn(em);
    });
  }

  /**
   * Advisory lock PostgreSQL — empêche les opérations concurrentes sur la même entité.
   * Le lock est libéré automatiquement à la fin de la transaction.
   */
  private async acquireAdvisoryLock(
    em: EntityManager,
    entityType: CancellationEntityType,
    entityId: string,
  ): Promise<void> {
    // Hash 32 bits stable de "entityType:entityId" → 2 entiers (lock à 64 bits)
    const key = `${entityType}:${entityId}`;
    const h = require('crypto').createHash('sha256').update(key).digest();
    const high = h.readInt32BE(0);
    const low = h.readInt32BE(4);
    await em.query(`SELECT pg_advisory_xact_lock($1, $2)`, [high, low]);
  }

  /**
   * Vérifie qu'aucune demande active n'existe déjà pour cette entité.
   */
  private async assertNoActiveCancellation(
    em: EntityManager,
    entityType: CancellationEntityType,
    entityId: string,
  ): Promise<void> {
    const existing = await em
      .createQueryBuilder(CancellationRequest, 'cr')
      .where('cr.entityType = :t', {
        t: entityType === CancellationEntityType.SALE ? 'SALE' : 'LOT',
      })
      .andWhere('cr.entityId = :id', { id: entityId })
      .andWhere('cr.status IN (:...statuses)', { statuses: ACTIVE_CANCELLATION_STATUSES })
      .getCount();

    if (existing > 0) {
      throw new ConflictException(
        'Une demande d\'annulation est déjà active sur cette vente ou ce lot. ' +
          'Veuillez attendre sa résolution avant d\'en créer une nouvelle.',
      );
    }
  }

  /**
   * Vérifie que le statut courant permet une annulation.
   */
  private assertCancellable(entityType: CancellationEntityType, currentStatus: string): void {
    const blocking = ['cancelled'];
    if (blocking.includes(currentStatus)) {
      throw new ConflictException(
        `Cette ${entityType === CancellationEntityType.SALE ? 'vente' : 'lot'} est déjà annulée.`,
      );
    }
    // Une vente 'closed' avec adjudication finale peut nécessiter LEGAL_DISPUTE,
    // mais on laisse la phase juridique gérer cela via legalCheck.
  }

  /**
   * Charge l'entité (sale ou lot) via requête brute.
   */
  private async loadEntity(
    em: EntityManager,
    entityType: CancellationEntityType,
    entityId: string,
  ): Promise<any> {
    const table = entityType === CancellationEntityType.SALE ? 'sales' : 'lots';
    const rows = await em.query(
      `SELECT * FROM mazadtn.${table} WHERE id = $1 LIMIT 1`,
      [entityId],
    );
    if (!rows || rows.length === 0) {
      throw new NotFoundException(
        `${entityType === CancellationEntityType.SALE ? 'Vente' : 'Lot'} introuvable.`,
      );
    }
    // Mapper colonnes snake_case vers camelCase pour cohérence
    const row = rows[0];
    return {
      ...row,
      saleId: row.sale_id,
      sellerId: row.seller_id,
      startingPrice: row.starting_price,
      currentPrice: row.current_price,
      reservePrice: row.reserve_price,
      bidCount: row.bid_count,
      startAt: row.start_at,
      endAt: row.end_at,
      saleType: row.sale_type,
      sellerName: row.seller_name,
      depositAmount: row.deposit_amount,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      createdBy: row.created_by,
      createdByRole: row.created_by_role,
      bailiffOfficeId: row.bailiff_office_id,
      assignedBailiffId: row.assigned_bailiff_id,
      isFeatured: row.is_featured,
    };
  }

  /**
   * Met à jour le statut d'une entité (sale ou lot) via requête brute.
   */
  private async updateEntityStatus(
    em: EntityManager,
    entityType: CancellationEntityType,
    entityId: string,
    newStatus: string,
  ): Promise<void> {
    const table = entityType === CancellationEntityType.SALE ? 'sales' : 'lots';
    await em.query(
      `UPDATE mazadtn.${table} SET status = $1, updated_at = NOW() WHERE id = $2`,
      [newStatus, entityId],
    );
  }

  /**
   * Détecte les conditions juridiques bloquantes :
   * - paiements existants
   * - livraison effectuée
   * - adjudication terminée (winner officiel sur lot)
   */
  private async detectLegalConditions(
    em: EntityManager,
    entityType: CancellationEntityType,
    entityId: string,
    entity: any,
  ): Promise<{ hasBids: boolean; hasPayment: boolean; legalLock: boolean }> {
    let hasBids = false;
    let hasPayment = false;
    let hasDelivery = false;
    let hasAdjudication = false;

    if (entityType === CancellationEntityType.LOT) {
      // FIX 2026-05-23 : column name corrigée — la base utilise snake_case
      // (lot_id) et non camelCase ("lotId"). Cohérent avec bids.service.ts,
      // cron sales.cron.ts et toutes les autres queries SQL du codebase.
      const bidCount = await em.query(
        `SELECT COUNT(*)::int AS c FROM mazadtn.bids WHERE lot_id = $1`,
        [entityId],
      );
      hasBids = (bidCount?.[0]?.c ?? 0) > 0;

      const paymentCount = await em.query(
        `SELECT COUNT(*)::int AS c FROM mazadtn.payments WHERE lot_id = $1
         AND status NOT IN ('cancelled')`,
        [entityId],
      );
      hasPayment = (paymentCount?.[0]?.c ?? 0) > 0;

      // Adjudication terminée — statut 'sold' ou un winner officiel
      const currentStatus = String(entity.status || '').toLowerCase();
      hasAdjudication = ['sold', 'closed'].includes(currentStatus);
    } else {
      // Sale — agrège via les lots
      //
      // FIX 2026-05-23 #2 : payments.lot_id est varchar (entity sans @Column type)
      // alors que lots.id est uuid → operator does not exist: uuid = character varying.
      // Cast explicite p.lot_id::uuid pour rendre le JOIN possible.
      // (bids.lot_id est déjà uuid donc pas de cast nécessaire côté bids)
      const counts = await em.query(
        `SELECT
           (SELECT COUNT(*)::int FROM mazadtn.bids b
             JOIN mazadtn.lots l ON l.id = b.lot_id
             WHERE l.sale_id = $1) AS bid_count,
           (SELECT COUNT(*)::int FROM mazadtn.payments p
             JOIN mazadtn.lots l ON l.id = p.lot_id::uuid
             WHERE l.sale_id = $1 AND p.status NOT IN ('cancelled')) AS payment_count,
           (SELECT COUNT(*)::int FROM mazadtn.lots
             WHERE sale_id = $1 AND status IN ('sold','closed')) AS sold_count
         `,
        [entityId],
      );
      const c = counts?.[0] ?? {};
      hasBids = (c.bid_count ?? 0) > 0;
      hasPayment = (c.payment_count ?? 0) > 0;
      hasAdjudication = (c.sold_count ?? 0) > 0;
    }

    const legalLock = hasPayment || hasDelivery || hasAdjudication;
    return { hasBids, hasPayment, legalLock };
  }

  /**
   * Cascade : passe tous les lots annulables d'une vente en CANCELLED.
   * Lots non annulables (sold/closed avec adjudication) → LEGAL_DISPUTE_REQUIRED.
   */
  private async cascadeCancelLots(
    em: EntityManager,
    saleId: string,
    actor: ActorContext,
    auditContext: AuditContext,
  ): Promise<void> {
    const lots = await em.query(
      `SELECT id, status FROM mazadtn.lots WHERE sale_id = $1`,
      [saleId],
    );

    for (const lot of lots) {
      const status = String(lot.status || '').toLowerCase();
      // Lots déjà cancelled — skip
      if (status === 'cancelled') continue;
      // Lots avec adjudication/paiement → LEGAL_DISPUTE_REQUIRED
      const isLegalLock = ['sold', 'closed'].includes(status);

      const newStatus = isLegalLock ? 'legal_dispute_required' : 'cancelled';

      await em.query(
        `UPDATE mazadtn.lots SET status = $1, updated_at = NOW() WHERE id = $2`,
        [newStatus, lot.id],
      );

      await this.writeAuditLog(em, {
        action: isLegalLock ? AUDIT_ACTIONS.LEGAL_DISPUTE_REQUIRED : AUDIT_ACTIONS.LOT_CANCELLED,
        entity: 'lot',
        entityId: lot.id,
        actor,
        details: isLegalLock
          ? 'Lot bloqué juridiquement (adjudication/paiement existant)'
          : 'Cascade : annulation vente parente',
        category: 'LEGAL',
        previousStatus: status,
        newStatus,
        snapshotBefore: null,
        snapshotAfter: null,
        integrityHash: null,
        auditContext,
        severity: AuditSeverity.CRITICAL,
      });
    }
  }

  /**
   * Écrit un enregistrement dans activity_logs avec tous les champs ISO 27001.
   */
  private async writeAuditLog(
    em: EntityManager,
    log: {
      action: string;
      entity: string;
      entityId: string;
      actor: ActorContext;
      details: string;
      category: string | null;
      previousStatus: string | null;
      newStatus: string | null;
      snapshotBefore: any;
      snapshotAfter: any;
      integrityHash: string | null;
      auditContext: AuditContext;
      severity: AuditSeverity;
    },
  ): Promise<void> {
    const integrityHash =
      log.integrityHash ||
      sha256Hex({
        action: log.action,
        entity: log.entity,
        entityId: log.entityId,
        actor: log.actor.sub,
        details: log.details,
        previousStatus: log.previousStatus,
        newStatus: log.newStatus,
        capturedAt: new Date().toISOString(),
      });

    // FIX 2026-05-24 : la DB stocke les colonnes en snake_case
    // (entity_id, user_email, user_name) via @Column({ name: ... }) sur
    // l'entité ActivityLog. Les noms camelCase quotés provoquaient
    // « column "entityId" of relation "activity_logs" does not exist »
    // et bloquaient TOUTES les demandes d'annulation (500 Internal Server Error).
    await em.query(
      `INSERT INTO mazadtn.activity_logs
       (action, entity, entity_id, user_email, user_name, details, metadata,
        actor_role, snapshot_before, snapshot_after, integrity_hash,
        ip_address, user_agent, request_id, previous_status, new_status, category, severity)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9::jsonb, $10::jsonb, $11,
               $12, $13, $14, $15, $16, $17, $18)`,
      [
        log.action,
        log.entity,
        log.entityId,
        log.actor.email || null,
        log.actor.full_name || null,
        log.details,
        JSON.stringify({ actorId: log.actor.sub }),
        log.actor.role,
        log.snapshotBefore ? JSON.stringify(log.snapshotBefore) : null,
        log.snapshotAfter ? JSON.stringify(log.snapshotAfter) : null,
        integrityHash,
        log.auditContext.ipAddress,
        log.auditContext.userAgent,
        log.auditContext.requestId,
        log.previousStatus,
        log.newStatus,
        log.category,
        log.severity,
      ],
    );
  }
}
