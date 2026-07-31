import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { isBailiffRole } from '../../../common/auth/role-aliases';
import { DocumentChecklistConfig } from './document-checklist.config';
import {
  DOC_STATUS,
  DocStatus,
  REVIEW_TARGET_STATUSES,
  RequirementRow,
  SaleContext,
  SaleDocRow,
  calculateDocumentCompliance,
  mergeChecklist,
  resolveApplicableRequirements,
} from '../logic/document-checklist.logic';

interface Actor {
  id?: string;
  sub?: string;
  role?: string;
  email?: string;
}

interface ReviewItemDto {
  action?: string; // validate | reject | request_correction | mark_not_applicable | set_pending
  status?: string; // alternative directe (validée si ∈ REVIEW_TARGET_STATUSES)
  rejectionReason?: string;
  correctionComment?: string;
  isNotApplicable?: boolean;
}

const SCHEMA = 'mazadtn';
const ADMIN_ROLES = ['admin', 'super_admin', 'supervisor'];

@Injectable()
export class LegalDocumentChecklistService {
  private readonly logger = new Logger(LegalDocumentChecklistService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: DocumentChecklistConfig,
  ) {}

  private actorId(a?: Actor): string | null {
    return a?.id || a?.sub || null;
  }
  private isAdmin(a?: Actor): boolean {
    return ADMIN_ROLES.includes(String(a?.role || '').toLowerCase());
  }

  /** L'huissier non-admin doit être l'huissier assigné à la vente. */
  private async assertSaleAccess(saleId: string, actor?: Actor): Promise<void> {
    if (this.isAdmin(actor)) return;
    const role = String(actor?.role || '').toLowerCase();
    if (!isBailiffRole(role)) {
      throw new ForbiddenException('Accès réservé aux rôles habilités.');
    }
    const rev = (
      await this.dataSource
        .query(
          `SELECT bailiff_id FROM ${SCHEMA}.legal_reviews WHERE sale_id = $1 ORDER BY created_at DESC LIMIT 1`,
          [saleId],
        )
        .catch(() => [])
    )?.[0];
    const me = this.actorId(actor);
    if (!rev || !rev.bailiff_id || rev.bailiff_id !== me) {
      throw new ForbiddenException("Accès refusé : vous n'êtes pas l'huissier assigné à cette vente.");
    }
  }

  // ─────────────────────────── Contexte du dossier ───────────────────────────

  /** Contexte d'applicabilité, robuste aux colonnes optionnelles (to_jsonb). */
  private async resolveSaleContext(saleId: string): Promise<SaleContext> {
    const saleRow = (
      await this.dataSource
        .query(`SELECT to_jsonb(s.*) AS row FROM ${SCHEMA}.sales s WHERE s.id = $1 LIMIT 1`, [saleId])
        .catch(() => [])
    )?.[0]?.row;
    const lotRows: Array<{ row: any }> = await this.dataSource
      .query(`SELECT to_jsonb(l.*) AS row FROM ${SCHEMA}.lots l WHERE l.sale_id = $1`, [saleId])
      .catch(() => []);
    const cats = new Set<string>();
    (lotRows || []).forEach(({ row }) => {
      if (row?.category_id) cats.add(String(row.category_id).toLowerCase());
      if (row?.category) cats.add(String(row.category).toLowerCase());
    });
    return {
      saleType: saleRow?.sale_type ?? saleRow?.type ?? null,
      procedureType: saleRow?.procedure_type ?? null,
      jurisdiction: saleRow?.jurisdiction ?? saleRow?.governorate ?? null,
      lotCategoryIds: Array.from(cats),
    };
  }

  private async effectiveRequirements(): Promise<RequirementRow[]> {
    return this.dataSource
      .query(
        `SELECT * FROM ${SCHEMA}.legal_document_requirements
         WHERE status = 'approved' AND active = true
         ORDER BY display_order ASC, code ASC`,
      )
      .catch(() => []);
  }

  private async persistedRows(saleId: string): Promise<SaleDocRow[]> {
    return this.dataSource
      .query(`SELECT * FROM ${SCHEMA}.sale_legal_documents WHERE sale_id = $1`, [saleId])
      .catch(() => []);
  }

  /** Construit la checklist fusionnée (exigences effectives+applicables × lignes persistées). */
  private async buildChecklist(saleId: string) {
    const [reqsAll, docRows, ctx] = await Promise.all([
      this.effectiveRequirements(),
      this.persistedRows(saleId),
      this.resolveSaleContext(saleId),
    ]);
    const now = Date.now();
    const applicable = resolveApplicableRequirements(reqsAll, ctx, now);
    const items = mergeChecklist(applicable, docRows, now);
    return { applicable, docRows, ctx, items };
  }

  private async saleAvailableDocuments(saleId: string) {
    const rows = await this.dataSource
      .query(
        `SELECT id, document_number, action_type, created_at
         FROM ${SCHEMA}.legal_documents WHERE sale_id = $1 ORDER BY created_at ASC`,
        [saleId],
      )
      .catch(() => []);
    return (rows || []).map((r: any) => ({
      id: r.id,
      documentNumber: r.document_number,
      actionType: r.action_type,
      createdAt: r.created_at,
    }));
  }

  private async isHistoricalDossier(saleId: string, docRows: SaleDocRow[]): Promise<boolean> {
    if (docRows && docRows.length > 0) return false;
    const rev = (
      await this.dataSource
        .query(
          `SELECT status FROM ${SCHEMA}.legal_reviews WHERE sale_id = $1 ORDER BY created_at DESC LIMIT 1`,
          [saleId],
        )
        .catch(() => [])
    )?.[0];
    return String(rev?.status || '').toLowerCase() === 'published';
  }

  // ─────────────────────────── Lecture publique (huissier) ───────────────────────────

  /** Checklist complète d'un dossier (lecture). */
  async getChecklist(saleId: string, actor?: Actor) {
    if (!this.config.checklistEnabled) {
      // Flag OFF : réponse neutre, aucune exigence, l'UI conserve le placeholder.
      return {
        saleId,
        enabled: false,
        summary: null,
        completion: null,
        blockingIssues: [],
        blockingActive: false,
        requirements: [],
        availableDocuments: [],
        historicalNote: null,
      };
    }
    await this.assertSaleAccess(saleId, actor);
    const { items, docRows } = await this.buildChecklist(saleId);
    const compliance = calculateDocumentCompliance(items);
    const [availableDocuments, historical] = await Promise.all([
      this.saleAvailableDocuments(saleId),
      this.isHistoricalDossier(saleId, docRows),
    ]);
    return {
      saleId,
      enabled: true,
      summary: compliance,
      completion: {
        complianceRate: compliance.complianceRate,
        isComplete: compliance.isComplete,
        verifiedRequiredCount: compliance.verifiedRequiredCount,
        requiredCount: compliance.requiredCount,
      },
      blockingIssues: compliance.blockingItems,
      blockingActive: this.config.blockingEnabled,
      requirements: items,
      availableDocuments,
      historicalNote:
        historical && items.length > 0
          ? "Checklist documentaire non appliquée au moment de la validation historique de ce dossier."
          : null,
    };
  }

  /** Historique documentaire (append-only), plus récent d'abord. */
  async getHistory(saleId: string, actor?: Actor) {
    if (!this.config.checklistEnabled) return [];
    await this.assertSaleAccess(saleId, actor);
    const rows = await this.dataSource
      .query(
        `SELECT id, requirement_code, action, previous_status, new_status,
                actor_role, reason, comment, created_at
         FROM ${SCHEMA}.sale_legal_document_history
         WHERE sale_id = $1 ORDER BY created_at DESC LIMIT 200`,
        [saleId],
      )
      .catch(() => []);
    return (rows || []).map((r: any) => ({
      id: r.id,
      requirementCode: r.requirement_code || null,
      action: r.action,
      previousStatus: r.previous_status || null,
      newStatus: r.new_status || null,
      actorRole: r.actor_role || null,
      reason: r.reason || null,
      comment: r.comment || null,
      createdAt: r.created_at,
    }));
  }

  /** Initialise/actualise la checklist du dossier (idempotent). Crée les lignes manquantes. */
  async ensureSaleLegalChecklist(saleId: string, actor?: Actor) {
    if (!this.config.checklistEnabled) return this.getChecklist(saleId, actor);
    await this.assertSaleAccess(saleId, actor);
    const { applicable, docRows } = await this.buildChecklist(saleId);
    const existing = new Set((docRows || []).map((d) => String(d.requirement_id)));
    let created = 0;
    for (const r of applicable) {
      if (existing.has(String(r.id))) continue; // ne recrée jamais → préserve les décisions
      await this.dataSource
        .query(
          `INSERT INTO ${SCHEMA}.sale_legal_documents
             (id, sale_id, requirement_id, requirement_code, status, created_at, updated_at)
           VALUES (gen_random_uuid(), $1, $2, $3, 'missing', NOW(), NOW())
           ON CONFLICT (sale_id, requirement_id) DO NOTHING`,
          [saleId, r.id, r.code],
        )
        .catch((e: any) => this.logger.warn(`ensureChecklist insert failed: ${e?.message}`));
      created += 1;
    }
    if (created > 0) {
      await this.writeHistory({
        saleId,
        action: 'checklist_initialized',
        actor,
        comment: `${created} exigence(s) initialisée(s).`,
      });
    }
    return this.getChecklist(saleId, actor);
  }

  /** Revue d'un élément (valider / rejeter / demander correction / non applicable / en attente). */
  async reviewItem(saleId: string, itemId: string, dto: ReviewItemDto, actor?: Actor) {
    if (!this.config.checklistEnabled) {
      throw new NotFoundException('Module checklist documentaire désactivé.');
    }
    await this.assertSaleAccess(saleId, actor);

    // Résoudre la ligne : itemId = sale_legal_documents.id OU requirement_id (upsert si absent).
    let row = (
      await this.dataSource
        .query(`SELECT * FROM ${SCHEMA}.sale_legal_documents WHERE id = $1 AND sale_id = $2 LIMIT 1`, [
          itemId,
          saleId,
        ])
        .catch(() => [])
    )?.[0] as any;

    if (!row) {
      // itemId considéré comme requirement_id → vérifier qu'il est effectif+applicable
      const { applicable } = await this.buildChecklist(saleId);
      const req = applicable.find((r) => String(r.id) === String(itemId));
      if (!req) throw new NotFoundException('Exigence documentaire introuvable pour ce dossier.');
      await this.dataSource.query(
        `INSERT INTO ${SCHEMA}.sale_legal_documents
           (id, sale_id, requirement_id, requirement_code, status, created_at, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, 'missing', NOW(), NOW())
         ON CONFLICT (sale_id, requirement_id) DO NOTHING`,
        [saleId, req.id, req.code],
      );
      row = (
        await this.dataSource.query(
          `SELECT * FROM ${SCHEMA}.sale_legal_documents WHERE sale_id = $1 AND requirement_id = $2 LIMIT 1`,
          [saleId, req.id],
        )
      )?.[0];
    }
    if (!row) throw new NotFoundException('Élément de checklist introuvable.');

    // Résoudre l'action → statut cible + garde-fous.
    const action = String(dto.action || '').toLowerCase();
    const reason = String(dto.rejectionReason || '').trim();
    const comment = String(dto.correctionComment || '').trim();
    let target: DocStatus;
    let historyAction: string;

    if (action === 'validate' || dto.status === DOC_STATUS.VERIFIED) {
      target = DOC_STATUS.VERIFIED;
      historyAction = 'document_verified';
    } else if (action === 'reject' || dto.status === DOC_STATUS.REJECTED) {
      if (!reason) throw new BadRequestException('Un motif est requis pour rejeter un document.');
      target = DOC_STATUS.REJECTED;
      historyAction = 'document_rejected';
    } else if (action === 'request_correction') {
      if (!comment) throw new BadRequestException('Un commentaire est requis pour demander une correction.');
      target = DOC_STATUS.REJECTED;
      historyAction = 'correction_requested';
    } else if (action === 'mark_not_applicable' || dto.isNotApplicable || dto.status === DOC_STATUS.NOT_APPLICABLE) {
      // Autorisé uniquement si l'exigence le permet.
      const reqRow = (
        await this.dataSource.query(
          `SELECT allow_not_applicable FROM ${SCHEMA}.legal_document_requirements WHERE id = $1 LIMIT 1`,
          [row.requirement_id],
        )
      )?.[0];
      if (reqRow && reqRow.allow_not_applicable === false) {
        throw new BadRequestException("Cette exigence ne peut pas être déclarée « non applicable ».");
      }
      target = DOC_STATUS.NOT_APPLICABLE;
      historyAction = 'marked_not_applicable';
    } else if (action === 'set_pending' || dto.status === DOC_STATUS.PENDING_REVIEW) {
      target = DOC_STATUS.PENDING_REVIEW;
      historyAction = 'set_pending_review';
    } else {
      throw new BadRequestException('Action de revue invalide.');
    }

    if (!REVIEW_TARGET_STATUSES.includes(target)) {
      throw new BadRequestException('Statut cible non autorisé.');
    }

    const previousStatus = String(row.status || DOC_STATUS.MISSING);
    const now = new Date();
    await this.dataSource.query(
      `UPDATE ${SCHEMA}.sale_legal_documents
         SET status = $1,
             is_not_applicable = $2,
             rejection_reason = $3,
             correction_comment = $4,
             verified_by = CASE WHEN $1 = 'verified' THEN $5 ELSE verified_by END,
             verified_at = CASE WHEN $1 = 'verified' THEN $6 ELSE verified_at END,
             rejected_by = CASE WHEN $1 = 'rejected' THEN $5 ELSE rejected_by END,
             rejected_at = CASE WHEN $1 = 'rejected' THEN $6 ELSE rejected_at END,
             updated_at = $6
       WHERE id = $7`,
      [
        target,
        target === DOC_STATUS.NOT_APPLICABLE,
        historyAction === 'document_rejected' ? reason : null,
        historyAction === 'correction_requested' ? comment : null,
        this.actorId(actor),
        now,
        row.id,
      ],
    );

    await this.writeHistory({
      saleId,
      requirementId: row.requirement_id,
      saleLegalDocumentId: row.id,
      requirementCode: row.requirement_code,
      action: historyAction,
      previousStatus,
      newStatus: target,
      actor,
      reason: historyAction === 'document_rejected' ? reason : null,
      comment: historyAction === 'correction_requested' ? comment : null,
    });

    return this.getChecklist(saleId, actor);
  }

  /**
   * Évalue le blocage de la validation juridique. Retourne null si le blocage est OFF
   * (double flag). Ne bloque JAMAIS rétroactivement : ne compte que les exigences
   * effectives (approved+active) obligatoires+bloquantes applicables. 0 exigence → non bloqué.
   */
  async evaluateBlocking(
    saleId: string,
  ): Promise<{ blocked: boolean; count: number; message?: string; blockingItems: any[] } | null> {
    if (!this.config.blockingEnabled) return null;
    const { items } = await this.buildChecklist(saleId);
    const c = calculateDocumentCompliance(items);
    if (!c.hasBlockingIssues) return { blocked: false, count: 0, blockingItems: [] };
    return {
      blocked: true,
      count: c.blockingItems.length,
      blockingItems: c.blockingItems,
      message: `Validation impossible : ${c.blockingItems.length} document(s) obligatoire(s) restent incomplets.`,
    };
  }

  // ─────────────────────────── Référentiel (lecture + admin) ───────────────────────────

  /** Liste des exigences. Huissier → effectives ; admin → tout (option all). */
  async listRequirements(actor?: Actor, opts: { all?: boolean } = {}) {
    const wantAll = this.isAdmin(actor) && opts.all;
    const where = wantAll ? '' : `WHERE status = 'approved' AND active = true`;
    const rows = await this.dataSource
      .query(
        `SELECT id, code, label, description, category, sale_type, lot_category_id, procedure_type,
                jurisdiction, required, blocking, allow_not_applicable, active, status, version,
                effective_from, effective_to, legal_basis, validation_comment, validated_by,
                validated_at, display_order, validity_days, created_at, updated_at
         FROM ${SCHEMA}.legal_document_requirements ${where}
         ORDER BY display_order ASC, code ASC, version DESC`,
      )
      .catch(() => []);
    return rows || [];
  }

  private assertAdmin(actor?: Actor): void {
    if (!['admin', 'super_admin'].includes(String(actor?.role || '').toLowerCase())) {
      throw new ForbiddenException('Gestion du référentiel réservée aux administrateurs.');
    }
  }

  /** Crée une exigence — TOUJOURS en brouillon inactif (jamais approved/active à la création). */
  async createRequirement(dto: any, actor?: Actor) {
    this.assertAdmin(actor);
    if (!dto?.code || !dto?.label) throw new BadRequestException('code et label requis.');
    const row = (
      await this.dataSource.query(
        `INSERT INTO ${SCHEMA}.legal_document_requirements
           (id, code, label, description, category, sale_type, lot_category_id, procedure_type,
            jurisdiction, required, blocking, allow_not_applicable, active, status, version,
            legal_basis, validation_comment, display_order, validity_days, created_at, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
                 false, 'draft', $12, $13, $14, $15, $16, NOW(), NOW())
         RETURNING *`,
        [
          dto.code,
          dto.label,
          dto.description ?? null,
          dto.category ?? null,
          dto.sale_type ?? null,
          dto.lot_category_id ?? null,
          dto.procedure_type ?? null,
          dto.jurisdiction ?? null,
          dto.required === true,
          dto.blocking === true,
          dto.allow_not_applicable !== false,
          Number.isFinite(dto.version) ? dto.version : 1,
          dto.legal_basis ?? null,
          dto.validation_comment ?? null,
          Number.isFinite(dto.display_order) ? dto.display_order : 100,
          Number.isFinite(dto.validity_days) ? dto.validity_days : null,
        ],
      )
    )?.[0];
    return row;
  }

  /** Met à jour une exigence (uniquement tant qu'elle est en brouillon). */
  async updateRequirement(id: string, dto: any, actor?: Actor) {
    this.assertAdmin(actor);
    const cur = (
      await this.dataSource.query(`SELECT * FROM ${SCHEMA}.legal_document_requirements WHERE id = $1`, [id])
    )?.[0];
    if (!cur) throw new NotFoundException('Exigence introuvable.');
    if (String(cur.status).toLowerCase() !== 'draft') {
      throw new BadRequestException('Seule une exigence en brouillon peut être modifiée (créez une nouvelle version).');
    }
    const fields = [
      'label', 'description', 'category', 'sale_type', 'lot_category_id', 'procedure_type',
      'jurisdiction', 'required', 'blocking', 'allow_not_applicable', 'legal_basis',
      'validation_comment', 'display_order', 'validity_days',
    ];
    const sets: string[] = [];
    const params: any[] = [];
    let i = 1;
    for (const f of fields) {
      if (dto[f] !== undefined) {
        sets.push(`${f} = $${i++}`);
        params.push(dto[f]);
      }
    }
    if (sets.length === 0) return cur;
    params.push(id);
    const row = (
      await this.dataSource.query(
        `UPDATE ${SCHEMA}.legal_document_requirements SET ${sets.join(', ')}, updated_at = NOW()
         WHERE id = $${i} RETURNING *`,
        params,
      )
    )?.[0];
    return row;
  }

  /** Approuve (draft → approved + active). Trace validated_by/at. */
  async approveRequirement(id: string, dto: any, actor?: Actor) {
    this.assertAdmin(actor);
    const row = (
      await this.dataSource.query(
        `UPDATE ${SCHEMA}.legal_document_requirements
           SET status = 'approved', active = true, validated_by = $1, validated_at = NOW(),
               validation_comment = COALESCE($2, validation_comment),
               effective_from = COALESCE(effective_from, NOW()), updated_at = NOW()
         WHERE id = $3 AND status = 'draft' RETURNING *`,
        [this.actorId(actor), dto?.validation_comment ?? null, id],
      )
    )?.[0];
    if (!row) throw new BadRequestException('Exigence introuvable ou déjà approuvée/archivée.');
    return row;
  }

  /** Archive (→ archived, inactive). Ne supprime jamais (append-only côté données). */
  async archiveRequirement(id: string, actor?: Actor) {
    this.assertAdmin(actor);
    const row = (
      await this.dataSource.query(
        `UPDATE ${SCHEMA}.legal_document_requirements
           SET status = 'archived', active = false, effective_to = NOW(), updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [id],
      )
    )?.[0];
    if (!row) throw new NotFoundException('Exigence introuvable.');
    return row;
  }

  // ─────────────────────────── Audit documentaire ───────────────────────────

  private async writeHistory(args: {
    saleId: string;
    requirementId?: string | null;
    saleLegalDocumentId?: string | null;
    requirementCode?: string | null;
    action: string;
    previousStatus?: string | null;
    newStatus?: string | null;
    actor?: Actor;
    reason?: string | null;
    comment?: string | null;
  }): Promise<void> {
    try {
      await this.dataSource.query(
        `INSERT INTO ${SCHEMA}.sale_legal_document_history
           (id, sale_id, requirement_id, sale_legal_document_id, requirement_code, action,
            previous_status, new_status, actor_id, actor_role, reason, comment, created_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())`,
        [
          args.saleId,
          args.requirementId ?? null,
          args.saleLegalDocumentId ?? null,
          args.requirementCode ?? null,
          args.action,
          args.previousStatus ?? null,
          args.newStatus ?? null,
          this.actorId(args.actor),
          args.actor?.role || null,
          args.reason ?? null,
          args.comment ?? null,
        ],
      );
    } catch (e: any) {
      this.logger.warn(`writeHistory (doc) failed: ${e?.message}`);
    }
    // Best-effort : refléter aussi dans l'audit-trail de la vente (entity_type='sale').
    try {
      await this.dataSource.query(
        `INSERT INTO ${SCHEMA}.activity_logs
           (id, action, entity_type, entity_id, actor_id, actor_role, previous_status, new_status, created_at)
         VALUES (gen_random_uuid(), $1, 'sale', $2, $3, $4, $5, $6, NOW())`,
        [
          `legal_${args.action}`,
          args.saleId,
          this.actorId(args.actor),
          args.actor?.role || null,
          args.previousStatus ?? null,
          args.newStatus ?? null,
        ],
      );
    } catch {
      /* best-effort : l'audit documentaire dédié reste la source primaire */
    }
  }
}
