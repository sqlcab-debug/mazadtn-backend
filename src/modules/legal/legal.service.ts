import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { supervisorSaleIds } from '../../common/supervisor-scope.util';
import { LegalReview } from './entities/legal-review.entity';
import { LegalReviewHistory } from './entities/legal-review-history.entity';
import { VersioningService } from '../versioning/versioning.service';
import { LegalSignatureService } from './services/legal-signature.service';
import {
  isBailiffRole,
  BAILIFF_ROLE_ALIASES,
  BAILIFF_ROLES_SQL_IN,
} from '../../common/auth/role-aliases';
import { LegalDocumentService } from '../legal-documents/services/legal-document.service';
import { CreateLegalDocumentDto } from '../legal-documents/dto/create-legal-document.dto';
import { BillingService } from '../bailiff-billing/services/billing.service';
import { BailiffInvoiceType } from '../bailiff-billing/enums/billing.enums';
import { CommissionEngineService } from '../pricing/commission-engine.service';
import { FinancialSettlementService } from '../financial-settlement/financial-settlement.service';
import { LegalDocumentChecklistService } from './services/legal-document-checklist.service';

interface ActorContext {
  id?: string;
  sub?: string;
  role?: string;
  email?: string;
}

@Injectable()
export class LegalService {
  private readonly logger = new Logger(LegalService.name);

  constructor(
    @InjectRepository(LegalReview)
    private readonly reviewRepo: Repository<LegalReview>,
    @InjectRepository(LegalReviewHistory)
    private readonly historyRepo: Repository<LegalReviewHistory>,
    private readonly dataSource: DataSource,
    /**
     * P6-FIX (2026-05-25) : @Optional() retiré — LegalSignatureService est
     * toujours disponible (provider enregistré dans LegalModule + SecurityModule
     * importé). @Optional() masquait un faux risque et empêchait la détection
     * d'une éventuelle mauvaise configuration du module.
     * Le guard `if (!this.legalSignatureService)` dans safeSignDecision reste
     * en pure défense en profondeur mais ne sera jamais déclenché en prod.
     *
     * NOTE : placé AVANT le paramètre @Optional() versioningService car
     * TypeScript TS1016 interdit un paramètre requis après un paramètre optionnel.
     */
    private readonly legalSignatureService: LegalSignatureService,
    @Optional()
    private readonly versioningService?: VersioningService,
    /**
     * Sprint legal-documents (2026-05-27) : @Optional() car LegalDocumentsModule
     * peut être absent en test unitaire. En production LegalModule importe
     * LegalDocumentsModule → toujours injecté.
     * SAFE MODE : si absent → generatePvFireAndForget() est silencieux.
     */
    @Optional()
    private readonly legalDocumentService?: LegalDocumentService,
    /**
     * Sprint Facturation Huissier (2026-06) : @Optional() car BailiffBillingModule
     * peut être absent en test unitaire. En production LegalModule l'importe.
     * SAFE MODE : si absent OU si BAILIFF_BILLING_ENABLED=false → no-op silencieux.
     * Le couplage est fire-and-forget : ne bloque JAMAIS le workflow juridique.
     */
    @Optional()
    private readonly billingService?: BillingService,
    // Sprint A — moteur de commissions V2 (optionnel, gaté COMMISSION_ENGINE_V2_ENABLED)
    @Optional()
    private readonly commissionEngine?: CommissionEngineService,
    // F0.1 — règlement financier TTC (optionnel, gaté FINANCIAL_SETTLEMENT_ENGINE_ENABLED)
    @Optional()
    private readonly financialSettlement?: FinancialSettlementService,
    /**
     * ÉTAPE 3A — Checklist documentaire (optionnel : peut être absent en test unitaire).
     * Sert UNIQUEMENT au garde de complétude documentaire dans resubmit(), qui est
     * lui-même gaté par le double flag (BAILIFF_DOCUMENT_CHECKLIST_ENABLED +
     * BAILIFF_DOCUMENT_BLOCKING_ENABLED, OFF par défaut). Fail-open : jamais bloquant en erreur.
     */
    @Optional()
    private readonly documentChecklist?: LegalDocumentChecklistService,
  ) {}

  private actorIdOf(actor: ActorContext): string | null {
    return actor?.id || actor?.sub || null;
  }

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

  /**
   * PHASE 5B — Signe une décision juridique (best-effort).
   *
   * Wrappé try/catch : si la signature échoue (clé manquante, etc.) on log
   * et on continue — le workflow métier a déjà committé. Idempotence non
   * garantie (un retry crée une nouvelle signature), mais elles sont
   * ordonnées par signed_at donc traçables.
   */
  private async safeSignDecision(args: {
    resourceType:
      | 'sale_publication'
      | 'bailiff_assignment'
      | 'legal_resubmit'
      | 'legal_decision';
    resourceId: string;
    saleId: string;
    payload: Record<string, any>;
    actor: ActorContext;
    metadata?: Record<string, any>;
  }): Promise<void> {
    if (!this.legalSignatureService) return;
    try {
      await this.legalSignatureService.signResource({
        resourceType: args.resourceType,
        resourceId: args.resourceId,
        saleId: args.saleId,
        payload: args.payload,
        actor: args.actor,
        metadata: args.metadata,
      });
    } catch (err: any) {
      this.logger.error(
        `[5B] signResource failed for ${args.resourceType} ${args.resourceId}: ${err?.message}`,
      );
    }
  }

  private async writeHistory(args: {
    reviewId: string;
    saleId: string;
    action: string;
    fromStatus: string | null;
    toStatus: string | null;
    actor: ActorContext;
    notes?: string;
    metadata?: Record<string, any>;
  }): Promise<void> {
    await this.historyRepo.save(
      this.historyRepo.create({
        reviewId: args.reviewId,
        saleId: args.saleId,
        action: args.action,
        fromStatus: args.fromStatus,
        toStatus: args.toStatus,
        actorId: this.actorIdOf(args.actor),
        actorRole: args.actor?.role || null,
        notes: args.notes ?? null,
        metadata: args.metadata ?? null,
      }),
    );
  }

  /**
   * P4-FIX (2026-05-25): Journalisation du workflow legal dans activity_logs.
   *
   * Faille I01/J02/R06 (audit 2026-05-25) : les transitions juridiques
   * (assign, resubmit, supervisor-publish) n'apparaissaient pas dans
   * activity_logs — la chaîne de preuve était incomplète devant tribunal.
   *
   * On insère via DataSource.query() (SQL direct) pour éviter une dépendance
   * circulaire ActivityLogsModule ↔ LegalModule. L'insert est best-effort
   * (try/catch) : une erreur de log ne doit pas empêcher la transition métier.
   */
  private async writeActivityLog(args: {
    action: string;
    saleId: string;
    actor: ActorContext;
    details: string;
    metadata?: Record<string, any>;
  }): Promise<void> {
    try {
      const actorId = this.actorIdOf(args.actor);
      await this.dataSource.query(
        `INSERT INTO mazadtn.activity_logs
           (id, action, entity, entity_id, user_email, user_name, details, metadata, created_at)
         VALUES
           (gen_random_uuid(), $1, 'sale', $2, $3, $4, $5, $6, NOW())`,
        [
          args.action,
          args.saleId,
          args.actor?.email || null,
          args.actor?.role ? `[${args.actor.role}] ${actorId || ''}` : actorId,
          args.details,
          args.metadata ? JSON.stringify(args.metadata) : null,
        ],
      );
    } catch (err: any) {
      this.logger.warn(
        `[P4] activity_log write failed for action=${args.action} sale=${args.saleId}: ${err?.message}`,
      );
    }
  }

  /**
   * Décision PAR LOT de l'huissier (AVIS, NON destructif). Valider/refuser un lot :
   * enregistre la décision (upsert legal_lot_decisions) + audit activity_logs. N'affecte
   * NI le statut du lot NI celui de la vente (aucune publication) — la publication reste
   * au niveau vente (superviseur). Scoping : la vente du lot doit être assignée à cet
   * huissier (legal_reviews.bailiff_id), sauf admin/superviseur. Motif requis si refus.
   */
  async recordLotDecision(args: {
    lotId: string;
    decision: string;
    reason?: string;
    actor: ActorContext;
  }): Promise<{ lotId: string; saleId: string | null; decision: string; reason: string | null; updatedAt: string }> {
    const decision = String(args.decision || '').toLowerCase();
    if (decision !== 'validated' && decision !== 'rejected') {
      throw new BadRequestException('Décision invalide (validated|rejected).');
    }
    if (decision === 'rejected' && !String(args.reason || '').trim()) {
      throw new BadRequestException('Un motif est requis pour refuser un lot.');
    }
    const actorRole = String(args.actor?.role || '').toLowerCase();
    const actorId = this.actorIdOf(args.actor);
    const isAdmin = ['admin', 'super_admin', 'supervisor'].includes(actorRole);
    if (!isBailiffRole(actorRole) && !isAdmin) {
      throw new ForbiddenException("Seul un huissier assigné peut décider d'un lot.");
    }

    const lotRow = (
      await this.dataSource.query(`SELECT id, sale_id FROM mazadtn.lots WHERE id = $1 LIMIT 1`, [args.lotId])
    )?.[0];
    if (!lotRow) throw new NotFoundException('Lot introuvable.');
    const saleId: string | null = lotRow.sale_id || null;

    // Scoping : huissier non-admin doit être l'huissier assigné à la vente du lot.
    if (isBailiffRole(actorRole) && !isAdmin) {
      const rev = (
        await this.dataSource.query(
          `SELECT bailiff_id FROM mazadtn.legal_reviews WHERE sale_id = $1 ORDER BY created_at DESC LIMIT 1`,
          [saleId],
        )
      )?.[0];
      if (!rev || !rev.bailiff_id || rev.bailiff_id !== actorId) {
        throw new ForbiddenException("Accès refusé : vous n'êtes pas l'huissier assigné à cette vente.");
      }
    }

    const reason = decision === 'rejected' ? String(args.reason).trim() : null;
    await this.dataSource.query(
      `INSERT INTO mazadtn.legal_lot_decisions
         (id, lot_id, sale_id, decision, reason, decided_by, decided_by_role, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, NOW(), NOW())
       ON CONFLICT (lot_id) DO UPDATE SET
         decision = EXCLUDED.decision, reason = EXCLUDED.reason,
         decided_by = EXCLUDED.decided_by, decided_by_role = EXCLUDED.decided_by_role,
         sale_id = EXCLUDED.sale_id, updated_at = NOW()`,
      [args.lotId, saleId, decision, reason, actorId, args.actor?.role || null],
    );

    await this.writeActivityLog({
      action: decision === 'validated' ? 'legal_lot_validated' : 'legal_lot_rejected',
      saleId: saleId || args.lotId,
      actor: args.actor,
      details: `Lot ${args.lotId} ${decision === 'validated' ? 'validé' : 'refusé'} par huissier${reason ? ` — Motif : ${reason}` : ''}`,
      metadata: { lotId: args.lotId, saleId, decision, reason },
    });

    const row = (
      await this.dataSource.query(
        `SELECT lot_id, sale_id, decision, reason, updated_at FROM mazadtn.legal_lot_decisions WHERE lot_id = $1 LIMIT 1`,
        [args.lotId],
      )
    )?.[0];
    return {
      lotId: args.lotId,
      saleId,
      decision: row?.decision || decision,
      reason: row?.reason ?? reason,
      updatedAt: row?.updated_at || new Date().toISOString(),
    };
  }

  /** Décisions par lot d'une vente (badges UI). Lecture seule, best-effort. */
  async getLotDecisions(saleId: string): Promise<any[]> {
    const rows = await this.dataSource
      .query(
        `SELECT lot_id, sale_id, decision, reason, decided_by_role, updated_at
         FROM mazadtn.legal_lot_decisions WHERE sale_id = $1`,
        [saleId],
      )
      .catch(() => []);
    return (rows || []).map((r: any) => ({
      lotId: r.lot_id,
      saleId: r.sale_id,
      decision: r.decision,
      reason: r.reason || null,
      decidedByRole: r.decided_by_role || null,
      updatedAt: r.updated_at,
    }));
  }

  /**
   * Requête ENRICHIE des révisions (partagée pending / decided). ADDITIVE :
   * ajoute au socle historique le nom du soumetteur (join users), le nombre de lots,
   * le montant estimé (Σ starting_price), la commune (1re localisation de lot),
   * la PRIORITÉ (override r.priority sinon DÉRIVÉE de l'ancienneté) et l'échéance.
   * `where` filtre les statuts ; `params` alimente les $n éventuels.
   */
  private async queryEnrichedReviews(where: string, params: any[] = []): Promise<any[]> {
    return this.dataSource.query(
      `
      SELECT
        r.id            AS review_id,
        r.sale_id       AS sale_id,
        r.status        AS review_status,
        r.bailiff_id    AS bailiff_id,
        r.assigned_at   AS assigned_at,
        r.created_at    AS created_at,
        r.resubmitted_at AS resubmitted_at,
        r.published_at  AS published_at,
        r.rejected_at   AS rejected_at,
        r.rejection_reason AS rejection_reason,
        r.notes         AS notes,
        r.due_at        AS due_at,
        s.title         AS sale_title,
        s.status        AS sale_status,
        s.starts_at     AS sale_starts_at,
        s.ends_at       AS sale_ends_at,
        s.created_by    AS sale_created_by,
        s.created_by_role AS sale_created_by_role,
        NULLIF(TRIM(CONCAT(COALESCE(su.first_name, ''), ' ', COALESCE(su.last_name, ''))), '') AS submitted_by_name,
        CASE
          WHEN sr.sale_number IS NOT NULL
          THEN 'V-' || LPAD(sr.sale_number::text, 4, '0')
          ELSE NULL
        END             AS sale_reference,
        s.seller_id     AS seller_id,
        s.starts_at     AS start_at,
        s.ends_at       AS end_at,
        -- Priorité : override manuel sinon dérivée de l'ancienneté de la révision
        COALESCE(NULLIF(LOWER(r.priority), ''), CASE
          WHEN r.created_at < NOW() - INTERVAL '5 days' THEN 'haute'
          WHEN r.created_at < NOW() - INTERVAL '2 days' THEN 'moyenne'
          ELSE 'basse'
        END) AS priority,
        (SELECT COUNT(*) FROM mazadtn.lots l WHERE l.sale_id = s.id AND l.deleted_at IS NULL) AS lot_count,
        (SELECT COALESCE(SUM(l.starting_price::numeric), 0) FROM mazadtn.lots l WHERE l.sale_id = s.id AND l.deleted_at IS NULL) AS estimated_amount,
        (SELECT l.location_city FROM mazadtn.lots l WHERE l.sale_id = s.id AND l.location_city IS NOT NULL LIMIT 1) AS commune,
        CASE
          WHEN r.bailiff_id IS NOT NULL
           AND r.bailiff_id = s.created_by
           AND LOWER(COALESCE(s.created_by_role, '')) IN (${BAILIFF_ROLES_SQL_IN})
          THEN true ELSE false
        END AS conflict_of_interest,
        CASE
          WHEN LOWER(COALESCE(s.created_by_role, '')) IN (${BAILIFF_ROLES_SQL_IN})
          THEN 'FLOW_B' ELSE 'FLOW_A'
        END AS workflow_type
      FROM mazadtn.legal_reviews r
      LEFT JOIN mazadtn.sales s ON s.id = r.sale_id
      LEFT JOIN mazadtn.sale_references sr ON sr.sale_id = r.sale_id
      LEFT JOIN mazadtn.users su ON su.id = s.created_by
      -- Exclut les ventes supprimées (soft-delete) : une vente effacée côté admin
      -- ne doit plus apparaître dans les listes huissier (pending / validés / refusés).
      WHERE s.deleted_at IS NULL AND (${where})
      ORDER BY r.created_at DESC
      LIMIT 500
      `,
      params,
    );
  }

  /** GET /legal/sales/pending — ventes en attente de révision juridique (enrichi V2.1). */
  /**
   * Ventes en attente de révision. Scoping selon l'appelant :
   *  - `bailiffUserId` fourni (HUISSIER) → uniquement ses dossiers (r.bailiff_id = lui).
   *  - absent (admin / superviseur) → pending GLOBAL (pour assignation).
   */
  async listPendingSales(
    bailiffUserId?: string,
    supervisorUserId?: string,
  ): Promise<any[]> {
    const statuses = `r.status IN ('pending', 'assigned', 'in_review', 'resubmitted')`;
    // Huissier : uniquement les dossiers qui lui sont assignés.
    if (bailiffUserId) {
      return this.queryEnrichedReviews(
        `r.bailiff_id = $1 AND ${statuses}`,
        [bailiffUserId],
      );
    }
    // Superviseur (règle métier) : uniquement les ventes de son périmètre
    // (créées par lui ou ses vendeurs). Aucun périmètre ⇒ liste vide (jamais globale).
    if (supervisorUserId) {
      const ids = await supervisorSaleIds(this.dataSource, supervisorUserId);
      if (!ids.length) return [];
      return this.queryEnrichedReviews(
        `r.sale_id = ANY($1::uuid[]) AND ${statuses}`,
        [ids],
      );
    }
    // Admin / super_admin : file GLOBALE.
    return this.queryEnrichedReviews(statuses);
  }

  /**
   * GET /bailiff/me/decided-reviews — révisions DÉCIDÉES par l'huissier courant
   * (published = validées, rejected = refusées) → onglets « Validés »/« Refusés ».
   * Additif, lecture seule, scopé bailiff_id.
   */
  async listBailiffDecidedReviews(bailiffUserId: string): Promise<any[]> {
    if (!bailiffUserId) return [];
    return this.queryEnrichedReviews(
      `r.bailiff_id = $1 AND r.status IN ('published', 'rejected')`,
      [bailiffUserId],
    );
  }

  /**
   * Bailiff-Sales-Lots (read-only) — ventes visibles par l'huissier + leurs lots + flags d'action.
   * 100 % ADDITIF, lecture seule. Réutilise l'état legal_review pour calculer canValidateSale/canRejectSale.
   * Validation par lot non implémentée au backend → canValidateLot/canRejectLot = false (périmètre VENTE d'abord).
   */
  async bailiffSalesWithLots(actorUserId: string): Promise<any[]> {
    const officeRow = (
      await this.dataSource.query(`SELECT bailiff_office_id FROM mazadtn.users WHERE id = $1`, [actorUserId])
    )?.[0];
    const officeId = officeRow?.bailiff_office_id || null;

    const sales = await this.dataSource.query(
      `
      SELECT
        s.id AS sale_id, s.title AS sale_title, s.status AS sale_status,
        s.created_by, s.created_by_role, s.assigned_bailiff_id, s.starts_at, s.ends_at,
        r.id AS review_id, r.status AS review_status, r.bailiff_id, r.assigned_by, r.assigned_at,
        CASE WHEN sr.sale_number IS NOT NULL THEN 'V-' || LPAD(sr.sale_number::text, 4, '0') ELSE NULL END AS sale_reference,
        CASE WHEN LOWER(COALESCE(s.created_by_role,'')) IN (${BAILIFF_ROLES_SQL_IN}) THEN 'FLOW_B' ELSE 'FLOW_A' END AS workflow_type,
        CASE WHEN r.bailiff_id IS NOT NULL AND r.bailiff_id = s.created_by
                  AND LOWER(COALESCE(s.created_by_role,'')) IN (${BAILIFF_ROLES_SQL_IN}) THEN true ELSE false END AS conflict_of_interest
      FROM mazadtn.sales s
      LEFT JOIN mazadtn.legal_reviews r ON r.sale_id = s.id AND r.status NOT IN ('published','rejected')
      LEFT JOIN mazadtn.sale_references sr ON sr.sale_id = s.id
      WHERE s.deleted_at IS NULL
        AND ( s.assigned_bailiff_id = $1 OR s.created_by = $1 OR r.bailiff_id = $1
              OR ($2::uuid IS NOT NULL AND s.bailiff_office_id = $2) )
      ORDER BY s.created_at DESC
      LIMIT 500
    `,
      [actorUserId, officeId],
    );

    const saleIds = sales.map((s: any) => s.sale_id);
    const lotsBySale: Record<string, any[]> = {};
    if (saleIds.length) {
      const lots = await this.dataSource.query(
        `
        SELECT id, sale_id, reference, lot_number, title, status, location_city, location_governorate,
               starting_price, current_price, bid_count, starts_at, ends_at, image_url
        FROM mazadtn.lots
        WHERE sale_id = ANY($1) AND deleted_at IS NULL
        ORDER BY lot_number NULLS LAST, created_at ASC
      `,
        [saleIds],
      );
      for (const l of lots) {
        (lotsBySale[l.sale_id] ||= []).push(l);
      }
    }

    const ACTIONABLE_REVIEW = ['assigned', 'in_review'];
    return sales.map((s: any) => {
      const isAssignedToMe = s.bailiff_id === actorUserId;
      const submittedBySupervisor =
        !!s.review_id && ACTIONABLE_REVIEW.includes(String(s.review_status)) && s.sale_status === 'legal_review';
      const canAct = submittedBySupervisor && isAssignedToMe && !s.conflict_of_interest;
      const lots = (lotsBySale[s.sale_id] || []).map((l: any) => ({
        lotId: l.id,
        lotReference: l.reference || l.lot_number || null,
        title: l.title,
        mainImageUrl: l.image_url || null,
        location: [l.location_city, l.location_governorate].filter(Boolean).join(', ') || null,
        startingPrice: l.starting_price,
        currentPrice: l.current_price,
        currency: 'TND',
        bidsCount: l.bid_count ?? 0,
        status: l.status,
        startDate: l.starts_at,
        endDate: l.ends_at,
        isPublic: ['active', 'published'].includes(String(l.status)),
        canValidateLot: false, // validation par lot non implémentée (périmètre VENTE d'abord)
        canRejectLot: false,
      }));
      return {
        saleId: s.sale_id,
        saleReference: s.sale_reference || `V-${String(s.sale_id).slice(0, 8)}`,
        saleTitle: s.sale_title,
        saleStatus: s.sale_status,
        source: s.workflow_type,
        submittedByRole: submittedBySupervisor ? 'supervisor' : null,
        submittedByUserId: s.assigned_by || null,
        assignedBailiffId: s.bailiff_id || s.assigned_bailiff_id || null,
        validatedByBailiffId: ['resubmitted'].includes(String(s.review_status)) ? s.bailiff_id : null,
        conflictOfInterest: !!s.conflict_of_interest,
        lotsCount: lots.length,
        canValidateSale: canAct,
        canRejectSale: canAct,
        lots,
      };
    });
  }

  /** Crée ou retourne la review en cours pour une vente */
  async ensureReview(
    saleId: string,
    actor: ActorContext,
  ): Promise<LegalReview> {
    let review = await this.reviewRepo.findOne({
      where: { saleId, status: 'pending' as any },
      order: { createdAt: 'DESC' },
    });
    if (!review) {
      // Cherche n'importe quelle review non terminale
      review = await this.reviewRepo
        .createQueryBuilder('r')
        .where('r.saleId = :sid', { sid: saleId })
        .andWhere("r.status NOT IN ('published', 'rejected')")
        .orderBy('r.createdAt', 'DESC')
        .getOne();
    }
    if (!review) {
      review = await this.reviewRepo.save(
        this.reviewRepo.create({ saleId, status: 'pending' }),
      );
      await this.writeHistory({
        reviewId: review.id,
        saleId,
        action: 'created',
        fromStatus: null,
        toStatus: 'pending',
        actor,
      });
    }
    return review;
  }

  /**
   * POST /legal/sales/:id/assign — superviseur assigne un huissier.
   *
   * QW5 (sprint hardening 2026-05-22) : refus du conflit d'intérêt —
   * impossible d'assigner comme validateur juridique l'huissier qui a
   * lui-même créé la vente (cas Flow B). Le superviseur doit choisir
   * un autre huissier (séparation des pouvoirs).
   */
  async assignBailiff(args: {
    saleId: string;
    bailiffId: string;
    actor: ActorContext;
    notes?: string;
  }): Promise<LegalReview> {
    // ── QW5 : check conflit d'intérêt AVANT toute écriture ──────────────────────
    // BUG CORRIGÉ (2026-07-17) : ce contrôle était placé APRÈS ensureReview(). Or
    // ensureReview() CRÉE une legal_review 'pending' si aucune révision non-terminale
    // n'existe. En FLOW_B la review inhérente est 'published' (donc terminale) → ensureReview
    // n'en trouvait pas → il en créait une 'pending' PARASITE, puis QW5 levait l'exception
    // SANS rollback. Résultat : chaque clic « Assigner » sur une vente FLOW_B laissait une
    // review 'pending' qui rendait la vente IMPUBLIABLE (supervisorPublish lit la dernière
    // review et exige 'published'). On vérifie donc le conflit AVANT d'écrire quoi que ce soit.
    const saleRow = await this.dataSource.query(
      `SELECT created_by, created_by_role FROM mazadtn.sales WHERE id = $1 LIMIT 1`,
      [args.saleId],
    );
    const sale = saleRow?.[0];
    if (sale) {
      const createdByRole = String(sale.created_by_role || '').toLowerCase();
      const isCreatorBailiff = isBailiffRole(createdByRole);
      if (isCreatorBailiff && sale.created_by === args.bailiffId) {
        throw new BadRequestException(
          "Conflit d'intérêt : un huissier ne peut pas être assigné comme " +
            "validateur juridique d'une vente qu'il a lui-même créée. " +
            'Veuillez choisir un autre huissier pour la révision.',
        );
      }
    }

    const review = await this.ensureReview(args.saleId, args.actor);

    if (review.status === 'published' || review.status === 'rejected') {
      throw new BadRequestException(
        'La révision est déjà clôturée. Impossible de réassigner.',
      );
    }

    const fromStatus = review.status;
    const now = new Date();
    review.bailiffId = args.bailiffId;
    review.assignedBy = this.actorIdOf(args.actor);
    review.assignedAt = now;
    review.status = 'assigned';
    if (args.notes) review.notes = args.notes;
    const saved = await this.reviewRepo.save(review);

    await this.writeHistory({
      reviewId: saved.id,
      saleId: args.saleId,
      action: 'assign_bailiff',
      fromStatus,
      toStatus: 'assigned',
      actor: args.actor,
      notes: args.notes,
      metadata: { bailiffId: args.bailiffId },
    });

    // Met à jour le statut de la vente vers legal_review
    await this.dataSource.query(
      `UPDATE mazadtn.sales SET status = 'legal_review', updated_at = NOW() WHERE id = $1`,
      [args.saleId],
    );

    // P4-FIX (2026-05-25): Logguer l'assignation dans activity_logs (I01/J02)
    await this.writeActivityLog({
      action: 'legal_assign_bailiff',
      saleId: args.saleId,
      actor: args.actor,
      details: `Huissier ${args.bailiffId} assigné pour révision juridique (review=${saved.id})${args.notes ? ' — ' + args.notes : ''}`,
      metadata: {
        reviewId: saved.id,
        bailiffId: args.bailiffId,
        fromStatus,
        toStatus: 'assigned',
      },
    });

    // PHASE 5B : signature cryptographique de l'assignation
    await this.safeSignDecision({
      resourceType: 'bailiff_assignment',
      resourceId: saved.id,
      saleId: args.saleId,
      actor: args.actor,
      payload: {
        action: 'assign_bailiff',
        reviewId: saved.id,
        saleId: args.saleId,
        bailiffId: args.bailiffId,
        actorId: this.actorIdOf(args.actor),
        actorRole: args.actor?.role || null,
        fromStatus,
        toStatus: 'assigned',
        assignedAt: saved.assignedAt
          ? saved.assignedAt.toISOString()
          : new Date().toISOString(),
        notes: args.notes || null,
      },
      metadata: { workflow: 'legal_assign_bailiff' },
    });

    // Sprint legal-documents : PV Assignation Huissier (fire-and-forget)
    this.generatePvFireAndForget({
      actionType: 'bailiff_assignment',
      saleId: args.saleId,
      legalReviewId: saved.id,
      generatedBy: this.actorIdOf(args.actor) ?? args.actor?.email ?? 'system',
      generatedByRole: args.actor?.role ?? 'supervisor',
      generatedByEmail: args.actor?.email ?? null,
    });

    // Sprint Facturation Huissier : honoraires certification des lots (fire-and-forget)
    this.billingService?.emitLotCertificationsFireAndForget({
      saleId: args.saleId,
      bailiffId: args.bailiffId,
      actorId: this.actorIdOf(args.actor),
      actorRole: args.actor?.role ?? null,
      actorEmail: args.actor?.email ?? null,
    });

    return saved;
  }

  /** POST /legal/sales/:id/resubmit — huissier renvoie au superviseur */
  async resubmit(args: {
    saleId: string;
    actor: ActorContext;
    notes?: string;
  }): Promise<LegalReview> {
    const review = await this.reviewRepo
      .createQueryBuilder('r')
      .where('r.saleId = :sid', { sid: args.saleId })
      .andWhere("r.status NOT IN ('published', 'rejected')")
      .orderBy('r.createdAt', 'DESC')
      .getOne();

    if (!review) {
      throw new NotFoundException(
        'Aucune révision juridique en cours pour cette vente.',
      );
    }
    if (review.status === 'pending') {
      throw new BadRequestException(
        "La révision doit être assignée à un huissier avant d'être resoumise.",
      );
    }
    // Anti-double-validation : une vente déjà validée juridiquement ne peut pas l'être à nouveau.
    if (review.status === 'resubmitted') {
      throw new BadRequestException(
        'Cette vente a déjà été validée juridiquement — elle est en attente de publication par le superviseur.',
      );
    }

    // F-AUTHZ-LEGAL (audit sécurité 2026-11-16) : seul l'huissier ASSIGNÉ (ou un
    // admin/superviseur) peut VALIDER juridiquement la vente. Sans cette garde,
    // n'importe quel huissier (même non assigné, d'un autre dossier) pouvait faire
    // avancer la vente d'autrui vers publication. Symétrique à rejectByBailiff.
    {
      const actorRole = String(args.actor?.role || '').toLowerCase();
      const actorId = this.actorIdOf(args.actor);
      const isStaff =
        actorRole === 'admin' ||
        actorRole === 'super_admin' ||
        actorRole === 'supervisor';
      if (isBailiffRole(actorRole) && !isStaff) {
        if (!review.bailiffId || review.bailiffId !== actorId) {
          throw new ForbiddenException(
            "Accès refusé : vous n'êtes pas l'huissier assigné à cette révision.",
          );
        }
      }
    }

    // ── ÉTAPE 3A — Garde de complétude documentaire (double flag, OFF par défaut) ──
    // N'a d'effet que si BAILIFF_DOCUMENT_CHECKLIST_ENABLED && BAILIFF_DOCUMENT_BLOCKING_ENABLED.
    // Ne bloque JAMAIS rétroactivement : seules les exigences approved+active+required+blocking
    // APPLICABLES au dossier comptent (0 exigence effective → aucun blocage). Fail-open : une
    // erreur d'évaluation ne casse pas le workflow (on ne bloque qu'un blocage EXPLICITE).
    if (this.documentChecklist) {
      const gate = await this.documentChecklist.evaluateBlocking(args.saleId).catch((err: any) => {
        this.logger.warn(`[3A] evaluateBlocking failed (fail-open): ${err?.message}`);
        return null;
      });
      if (gate && gate.blocked) {
        throw new BadRequestException(
          gate.message ||
            `Validation impossible : ${gate.count} document(s) obligatoire(s) restent incomplets.`,
        );
      }
    }

    const fromStatus = review.status;
    review.status = 'resubmitted';
    review.resubmittedAt = new Date();
    if (args.notes) review.notes = args.notes;
    const saved = await this.reviewRepo.save(review);

    await this.writeHistory({
      reviewId: saved.id,
      saleId: args.saleId,
      action: 'resubmit',
      fromStatus,
      toStatus: 'resubmitted',
      actor: args.actor,
      notes: args.notes,
    });

    // P4-FIX (2026-05-25): Logguer le resubmit dans activity_logs (I01/J02)
    await this.writeActivityLog({
      action: 'legal_resubmit',
      saleId: args.saleId,
      actor: args.actor,
      details: `Huissier a validé juridiquement la vente (review=${saved.id}, soumis au superviseur)${args.notes ? ' — ' + args.notes : ''}`,
      metadata: {
        reviewId: saved.id,
        bailiffId: saved.bailiffId,
        fromStatus,
        toStatus: 'resubmitted',
      },
    });

    // PHASE 5B : signature cryptographique du resubmit huissier
    await this.safeSignDecision({
      resourceType: 'legal_resubmit',
      resourceId: saved.id,
      saleId: args.saleId,
      actor: args.actor,
      payload: {
        action: 'resubmit',
        reviewId: saved.id,
        saleId: args.saleId,
        bailiffId: saved.bailiffId,
        actorId: this.actorIdOf(args.actor),
        actorRole: args.actor?.role || null,
        fromStatus,
        toStatus: 'resubmitted',
        resubmittedAt: saved.resubmittedAt
          ? saved.resubmittedAt.toISOString()
          : new Date().toISOString(),
        notes: args.notes || null,
      },
      metadata: { workflow: 'legal_bailiff_resubmit' },
    });

    // Sprint legal-documents : PV Validation Juridique Huissier (fire-and-forget)
    this.generatePvFireAndForget({
      actionType: 'legal_resubmit',
      saleId: args.saleId,
      legalReviewId: saved.id,
      generatedBy: this.actorIdOf(args.actor) ?? args.actor?.email ?? 'system',
      generatedByRole: args.actor?.role ?? 'bailiff',
      generatedByEmail: args.actor?.email ?? null,
    });

    // Sprint Facturation Huissier : honoraires validation juridique (fire-and-forget)
    this.billingService?.emitForEventFireAndForget({
      invoiceType: BailiffInvoiceType.LEGAL_VALIDATION,
      saleId: args.saleId,
      bailiffId: saved.bailiffId ?? '',
      actorId: this.actorIdOf(args.actor),
      actorRole: args.actor?.role ?? null,
      actorEmail: args.actor?.email ?? null,
    });

    return saved;
  }

  /** POST /legal/sales/:id/supervisor-publish — superviseur publie après avis huissier */
  async supervisorPublish(args: {
    saleId: string;
    actor: ActorContext;
    notes?: string;
  }): Promise<LegalReview> {
    const review = await this.reviewRepo
      .createQueryBuilder('r')
      .where('r.saleId = :sid', { sid: args.saleId })
      .andWhere("r.status NOT IN ('published', 'rejected')")
      .orderBy('r.createdAt', 'DESC')
      .getOne();

    if (!review) {
      throw new NotFoundException(
        'Aucune révision juridique en cours pour cette vente.',
      );
    }
    if (review.status !== 'resubmitted') {
      throw new BadRequestException(
        "La vente doit être resoumise par l'huissier avant d'être publiée par le superviseur.",
      );
    }

    // Garde-fou : chaque lot doit avoir un PRIX DE DÉPART > 0 avant publication.
    // (Même contrôle que sales.activate ; inline ici car pas d'injection SalesService.)
    const noPriceLots = await this.dataSource.query(
      `SELECT id, title FROM mazadtn.lots
        WHERE sale_id = $1 AND deleted_at IS NULL
          AND status NOT IN ('sold','unsold','closed','cancelled','rejected')
          AND (starting_price IS NULL OR starting_price::numeric <= 0)
        ORDER BY created_at ASC`,
      [args.saleId],
    );
    if (noPriceLots.length > 0) {
      const titles = noPriceLots.map((r: any) => r.title || r.id).slice(0, 10).join(', ');
      throw new BadRequestException({
        error: 'LOT_STARTING_PRICE_REQUIRED',
        message: `Publication impossible : ${noPriceLots.length} lot(s) sans prix de départ (> 0) — ${titles}. Renseignez un prix de départ pour chaque lot avant de valider la vente.`,
      });
    }

    // Garde-fou titre : refuser un titre finissant par « (Copie) » (duplication non renommée).
    const [saleTitleRow] = await this.dataSource.query(
      `SELECT title FROM mazadtn.sales WHERE id = $1`,
      [args.saleId],
    );
    if (/\(\s*copie\s*\)\s*$/i.test(String(saleTitleRow?.title || ''))) {
      throw new BadRequestException(
        'Le titre de la vente se termine par « (Copie) ». Renommez la vente (retirez « (Copie) ») avant de la publier.',
      );
    }

    const fromStatus = review.status;
    review.status = 'published';
    review.publishedAt = new Date();
    if (args.notes) review.notes = args.notes;
    const saved = await this.reviewRepo.save(review);

    await this.writeHistory({
      reviewId: saved.id,
      saleId: args.saleId,
      action: 'supervisor_publish',
      fromStatus,
      toStatus: 'published',
      actor: args.actor,
      notes: args.notes,
    });

    // Bascule le statut de la vente vers active (ou upcoming si starts_at futur)
    await this.dataSource.query(
      // FIX FUSEAU 2026-07-22 : `starts_at` est un `timestamp SANS fuseau` en
      // heure locale (app TZ=Africa/Tunis) ; la session Postgres est en UTC.
      // On interprète la date naïve en Africa/Tunis pour décider upcoming/active
      // à l'heure locale voulue (cohérent avec le cron d'activation).
      `UPDATE mazadtn.sales
         SET status = CASE
           WHEN starts_at IS NOT NULL AND (starts_at AT TIME ZONE 'Africa/Tunis') > NOW() THEN 'upcoming'
           ELSE 'active'
         END,
         updated_at = NOW()
       WHERE id = $1`,
      [args.saleId],
    );

    // FIX 2026-08-14 : CASCADER le statut + dates sur les LOTS (comme sales.activate()
    // et le cron d'auto-activation). Sans cette cascade, la publication via le workflow
    // juridique (legal_supervisor_publish) rendait la VENTE active/upcoming mais laissait
    // ses lots en 'preparation' → invisibles (findActive ne montre que active/published/
    // upcoming) et non enchérissables. On aligne chaque lot non terminal sur la vente.
    await this.dataSource.query(
      `UPDATE mazadtn.lots l
          SET status = s.status,
              starts_at = s.starts_at,
              ends_at = s.ends_at,
              updated_at = NOW()
         FROM mazadtn.sales s
        WHERE l.sale_id = s.id
          AND s.id = $1
          AND l.deleted_at IS NULL
          AND l.status NOT IN ('sold', 'unsold', 'closed', 'cancelled', 'rejected')`,
      [args.saleId],
    );

    // PHASE 3D : SNAPSHOT IMMUTABLE publication via workflow huissier.
    // Lit la vente fraîchement mise à jour pour capturer son état final
    // (status = 'active' ou 'upcoming', dates), puis create version.
    // PHASE 5B : capture la version produite pour inclure dans la signature.
    let publishedSaleVersionNo: number | null = null;
    let publishedSaleVersionHash: string | null = null;
    let publishedSalePayloadHash: string | null = null;
    if (this.versioningService) {
      try {
        const saleRows = await this.dataSource.query(
          `SELECT id, title, slug, description, status, sale_type, seller_name,
                  starts_at, ends_at, deposit_amount, is_featured,
                  created_by, created_by_role, assigned_bailiff_id, bailiff_office_id
           FROM mazadtn.sales WHERE id = $1 LIMIT 1`,
          [args.saleId],
        );
        const sRow = saleRows?.[0];
        if (sRow) {
          // Compte de lots pour métadonnée
          const lotsRow = await this.dataSource
            .query(
              `SELECT COUNT(*)::int AS cnt FROM mazadtn.lots WHERE sale_id = $1`,
              [args.saleId],
            )
            .catch(() => [{ cnt: 0 }]);
          const lotsCount = Number(lotsRow?.[0]?.cnt || 0);

          const version = await this.versioningService.createSaleVersion({
            entityId: args.saleId,
            payload: {
              id: sRow.id,
              title: sRow.title,
              slug: sRow.slug,
              description: sRow.description,
              status: sRow.status,
              saleType: sRow.sale_type,
              sellerName: sRow.seller_name,
              startsAt: sRow.starts_at
                ? new Date(sRow.starts_at).toISOString()
                : null,
              endsAt: sRow.ends_at
                ? new Date(sRow.ends_at).toISOString()
                : null,
              depositAmount: sRow.deposit_amount,
              isFeatured: !!sRow.is_featured,
              createdBy: sRow.created_by,
              createdByRole: sRow.created_by_role,
              assignedBailiffId: sRow.assigned_bailiff_id,
              bailiffOfficeId: sRow.bailiff_office_id,
              // Snapshot legal pour traçabilité huissier
              legalReviewId: saved.id,
              legalBailiffId: saved.bailiffId,
              legalAssignedBy: saved.assignedBy,
              legalAssignedAt: saved.assignedAt
                ? saved.assignedAt.toISOString()
                : null,
              legalResubmittedAt: saved.resubmittedAt
                ? saved.resubmittedAt.toISOString()
                : null,
              legalPublishedAt: saved.publishedAt
                ? saved.publishedAt.toISOString()
                : null,
            },
            eventType: 'published',
            actor: args.actor,
            reason:
              'Publication officielle après validation juridique huissier (snapshot immutable preuve juridique)',
            metadata: {
              publishedVia: 'legal_workflow_supervisor_publish',
              lotsCount,
              legalReviewId: saved.id,
            },
          });
          publishedSaleVersionNo = version.versionNo;
          publishedSaleVersionHash = version.currentHash;
          publishedSalePayloadHash = version.payloadHash;
        }
      } catch (err: any) {
        this.logger.error(
          `Snapshot publication failed for sale=${args.saleId}: ${err?.message}`,
        );
        // Ne propage pas — le workflow legal a déjà commit la publication
      }
    }

    // P4-FIX (2026-05-25): Logguer la publication superviseur dans activity_logs (I01/J02)
    await this.writeActivityLog({
      action: 'legal_supervisor_publish',
      saleId: args.saleId,
      actor: args.actor,
      details: `Vente publiée par superviseur après révision juridique (review=${saved.id})${publishedSaleVersionNo ? ` — snapshot v${publishedSaleVersionNo}` : ''}${args.notes ? ' — ' + args.notes : ''}`,
      metadata: {
        reviewId: saved.id,
        bailiffId: saved.bailiffId,
        fromStatus,
        toStatus: 'published',
        saleVersionNo: publishedSaleVersionNo,
        saleVersionHash: publishedSaleVersionHash,
      },
    });

    // PHASE 5B : signature cryptographique de la publication superviseur.
    // Signe APRÈS le snapshot pour pouvoir inclure le version_no et le
    // current_hash de la version publiée — la signature lie le tribunal au
    // snapshot exact qui constitue la preuve juridique.
    await this.safeSignDecision({
      resourceType: 'sale_publication',
      resourceId: saved.id,
      saleId: args.saleId,
      actor: args.actor,
      payload: {
        action: 'supervisor_publish',
        reviewId: saved.id,
        saleId: args.saleId,
        bailiffId: saved.bailiffId,
        actorId: this.actorIdOf(args.actor),
        actorRole: args.actor?.role || null,
        fromStatus,
        toStatus: 'published',
        publishedAt: saved.publishedAt
          ? saved.publishedAt.toISOString()
          : new Date().toISOString(),
        // Lien fort avec le snapshot immutable (preuve juridique)
        publishedSaleVersionNo,
        publishedSaleVersionHash,
        publishedSalePayloadHash,
        notes: args.notes || null,
      },
      metadata: { workflow: 'legal_supervisor_publish' },
    });

    // Sprint legal-documents : PV Publication Officielle (fire-and-forget)
    // C'est le PV le plus important — la vente est publiée officiellement.
    this.generatePvFireAndForget({
      actionType: 'sale_publication',
      saleId: args.saleId,
      legalReviewId: saved.id,
      generatedBy: this.actorIdOf(args.actor) ?? args.actor?.email ?? 'system',
      generatedByRole: args.actor?.role ?? 'supervisor',
      generatedByEmail: args.actor?.email ?? null,
      contextSnapshot: {
        publishedSaleVersionNo,
        publishedSaleVersionHash,
        bailiffId: saved.bailiffId,
        publishedAt:
          saved.publishedAt?.toISOString() ?? new Date().toISOString(),
      },
    });

    // Sprint Facturation Huissier : honoraires PV publication officielle (fire-and-forget)
    this.billingService?.emitForEventFireAndForget({
      invoiceType: BailiffInvoiceType.OFFICIAL_PV,
      saleId: args.saleId,
      bailiffId: saved.bailiffId ?? '',
      actorId: this.actorIdOf(args.actor),
      actorRole: args.actor?.role ?? null,
      actorEmail: args.actor?.email ?? null,
    });

    // F0.1 — fige les conditions financières à la publication via workflow huissier
    // (gaté FINANCIAL_SETTLEMENT_ENGINE_ENABLED ; no-op si OFF ; fire-and-forget).
    if (this.financialSettlement) {
      this.financialSettlement.lockSaleTerms(args.saleId).catch(() => {
        /* non bloquant */
      });
    }

    // Sprint A — fige les snapshots de commission à la publication (gaté, best-effort,
    // fire-and-forget : ne bloque JAMAIS le workflow juridique). No-op si flag OFF.
    if (this.commissionEngine) {
      this.commissionEngine
        .snapshotSaleLots(args.saleId, this.actorIdOf(args.actor))
        .catch(() => {
          /* non bloquant */
        });
    }

    return saved;
  }

  /**
   * P2-FIX (2026-05-25): POST /legal/sales/:id/reject-by-bailiff
   *
   * Faille J01 (audit 2026-05-25) : il n'existait aucun endpoint permettant
   * à un huissier de refuser une vente non-conforme au Code des Obligations et
   * Contrats tunisien. Sans ce rejet explicite, un huissier assigné était
   * contraint de valider même une vente problématique.
   *
   * Ce endpoint :
   * - Passe legal_review.status à 'rejected'
   * - Passe sales.status à 'preparation' (renvoie à l'organisateur)
   * - Log dans legal_review_history (action='reject_by_bailiff')
   * - Log dans activity_logs (P4)
   * - Signature Ed25519 best-effort (P5B)
   *
   * Seul le bailiff assigné (review.bailiff_id) OU un ADMIN/SUPER_ADMIN peut rejeter.
   */
  async rejectByBailiff(args: {
    saleId: string;
    actor: ActorContext;
    reason: string;
  }): Promise<LegalReview> {
    const BAILIFF_ROLES_LOCAL = BAILIFF_ROLE_ALIASES;
    const actorRole = String(args.actor?.role || '').toLowerCase();
    const actorId = this.actorIdOf(args.actor);
    const isAdmin =
      actorRole === 'admin' ||
      actorRole === 'super_admin' ||
      actorRole === 'supervisor';

    if (!BAILIFF_ROLES_LOCAL.includes(actorRole) && !isAdmin) {
      throw new ForbiddenException(
        'Seul un huissier assigné peut rejeter une révision juridique.',
      );
    }

    // Motif obligatoire : protection déclarée du contrôleur (RejectLegalDto). @IsString laisse
    // toutefois passer une chaîne vide → garde de service (aligné sur recordLotDecision) pour
    // interdire un rejet non motivé. Fail-fast avant la lecture de la révision.
    if (!String(args.reason || '').trim()) {
      throw new BadRequestException(
        'Un motif est requis pour rejeter une révision juridique.',
      );
    }

    const review = await this.reviewRepo
      .createQueryBuilder('r')
      .where('r.saleId = :sid', { sid: args.saleId })
      .andWhere("r.status NOT IN ('published', 'rejected')")
      .orderBy('r.createdAt', 'DESC')
      .getOne();

    if (!review) {
      throw new NotFoundException(
        'Aucune révision juridique active pour cette vente.',
      );
    }

    // Un huissier non-admin ne peut rejeter QUE s'il est l'huissier assigné
    if (BAILIFF_ROLES_LOCAL.includes(actorRole) && !isAdmin) {
      if (!review.bailiffId || review.bailiffId !== actorId) {
        throw new ForbiddenException(
          "Accès refusé : vous n'êtes pas l'huissier assigné à cette révision.",
        );
      }
    }

    if (review.status === 'pending') {
      throw new BadRequestException(
        'La révision doit être assignée à un huissier avant de pouvoir être rejetée.',
      );
    }

    const fromStatus = review.status;
    review.status = 'rejected';
    review.rejectedAt = new Date();
    review.rejectedBy = actorId;
    if (args.reason) review.notes = args.reason;
    const saved = await this.reviewRepo.save(review);

    await this.writeHistory({
      reviewId: saved.id,
      saleId: args.saleId,
      action: 'reject_by_bailiff',
      fromStatus,
      toStatus: 'rejected',
      actor: args.actor,
      notes: args.reason,
      metadata: { bailiffId: review.bailiffId, rejectionReason: args.reason },
    });

    // Renvoie la vente en préparation pour correction
    await this.dataSource.query(
      `UPDATE mazadtn.sales SET status = 'preparation', updated_at = NOW() WHERE id = $1`,
      [args.saleId],
    );

    // P4 : log dans activity_logs
    await this.writeActivityLog({
      action: 'legal_reject_by_bailiff',
      saleId: args.saleId,
      actor: args.actor,
      details: `Révision juridique rejetée par huissier (review=${saved.id}) — Motif : ${args.reason}`,
      metadata: {
        reviewId: saved.id,
        bailiffId: review.bailiffId,
        fromStatus,
        toStatus: 'rejected',
        rejectionReason: args.reason,
      },
    });

    // PHASE 5B : signature best-effort du rejet
    await this.safeSignDecision({
      resourceType: 'legal_decision',
      resourceId: saved.id,
      saleId: args.saleId,
      actor: args.actor,
      payload: {
        action: 'reject_by_bailiff',
        reviewId: saved.id,
        saleId: args.saleId,
        bailiffId: review.bailiffId,
        actorId,
        actorRole: args.actor?.role || null,
        fromStatus,
        toStatus: 'rejected',
        rejectionReason: args.reason,
        rejectedAt: new Date().toISOString(),
      },
      metadata: { workflow: 'legal_bailiff_reject' },
    });

    // Sprint legal-documents : PV Rejet Juridique (fire-and-forget)
    this.generatePvFireAndForget({
      actionType: 'sale_rejection',
      saleId: args.saleId,
      legalReviewId: saved.id,
      generatedBy: actorId ?? args.actor?.email ?? 'system',
      generatedByRole: args.actor?.role ?? 'bailiff',
      generatedByEmail: args.actor?.email ?? null,
      contextSnapshot: { rejectionReason: args.reason },
    });

    return saved;
  }

  /** GET /legal/sales/:id/history — historique d'une révision */
  async getHistory(saleId: string): Promise<LegalReviewHistory[]> {
    return this.historyRepo.find({
      where: { saleId },
      order: { createdAt: 'DESC' },
    });
  }

  /** GET /legal/admin/bailiffs — liste des huissiers disponibles */
  async listBailiffs(): Promise<any[]> {
    // Récupère les utilisateurs avec rôle bailiff/huissier/auctioneer.
    // Note : users a first_name + last_name, pas full_name. On concat à la volée.
    return this.dataSource.query(`
      SELECT
        id,
        email,
        first_name AS "firstName",
        last_name  AS "lastName",
        TRIM(CONCAT(COALESCE(first_name, ''), ' ', COALESCE(last_name, ''))) AS "fullName",
        role,
        bailiff_office_id AS "bailiffOfficeId",
        created_at       AS "createdAt",
        last_login_at    AS "lastLoginAt",
        last_seen_at     AS "lastSeenAt"
      FROM mazadtn.users
      WHERE LOWER(role) IN (${BAILIFF_ROLES_SQL_IN})
      ORDER BY last_name ASC, first_name ASC
      LIMIT 200
    `);
  }
}
