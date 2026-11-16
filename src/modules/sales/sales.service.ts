import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { Sale } from './entities/sale.entity';
import { Lot } from '../lots/entities/lot.entity';
import {
  SALE_FULLY_LOCKED_STATUSES,
  isSaleContentFrozen,
  nonDateFields,
} from '../../common/sale-lock';
import { VersioningService } from '../versioning/versioning.service';
import { LegalDocumentService } from '../legal-documents/services/legal-document.service';
import {
  isBailiffRole,
  BAILIFF_ROLE_ALIASES,
} from '../../common/auth/role-aliases';
import { CommissionEngineService } from '../pricing/commission-engine.service';
import {
  FinancialSettlementService,
  resolveCreateTerms,
  validateSaleFinancialTerms,
  hasAnyFinancialInput,
} from '../financial-settlement/financial-settlement.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { emitGrowth } from '../../common/growth-events';
import {
  ContentTranslationHistoryService,
  normalizeTranslationValue,
  TranslationSource,
  TranslationActor,
} from '../content-translation/content-translation-history.service';

function slugify(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .trim();
}

@Injectable()
export class SalesService {
  constructor(
    @InjectRepository(Sale)
    private readonly salesRepository: Repository<Sale>,
    @InjectRepository(Lot)
    private readonly lotsRepository: Repository<Lot>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    // Optional pour ne pas casser les tests unitaires qui n'instancient pas
    // VersioningModule. En prod le DI le résout depuis VersioningModule.
    @Optional()
    private readonly versioningService?: VersioningService,
    // Sprint A — moteur de commissions V2 (optionnel, gaté COMMISSION_ENGINE_V2_ENABLED)
    @Optional()
    private readonly commissionEngine?: CommissionEngineService,
    // F0.1 — règlement financier TTC (optionnel, gaté FINANCIAL_SETTLEMENT_ENGINE_ENABLED)
    @Optional()
    private readonly financialSettlement?: FinancialSettlementService,
    // G1.0 — bus neutre Growth (fire-and-forget, optionnel)
    @Optional()
    private readonly eventEmitter?: EventEmitter2,
    /**
     * FLOW_B — PV automatique à la soumission d'une vente créée par un huissier.
     * @Optional() : absent en test unitaire → aucun PV, aucune erreur (fire-and-forget).
     */
    @Optional()
    private readonly legalDocumentService?: LegalDocumentService,
    // PHASE 8B-2 — traçabilité atomique des traductions (optionnel en test unitaire).
    @Optional()
    private readonly translationHistory?: ContentTranslationHistoryService,
  ) {}

  /** Lit les 4 variantes multilingues d'une vente sous forme de TranslationSource. */
  private saleTranslations(sale: Partial<Sale>): TranslationSource {
    return {
      titleAr: (sale as any).titleAr ?? null,
      titleEn: (sale as any).titleEn ?? null,
      descriptionAr: (sale as any).descriptionAr ?? null,
      descriptionEn: (sale as any).descriptionEn ?? null,
    };
  }

  /**
   * PHASE 8B-2 — mappe les variantes multilingues depuis le payload (DTO : déjà
   * validées en longueur/typage ; normalisées `''`→null). N'écrase une variante
   * que si la clé est fournie (compat payloads anciens), sauf en création
   * (`treatAllProvided`).
   */
  private applySaleTranslations(sale: Sale, data: any, treatAllProvided = false): void {
    for (const k of ['titleAr', 'titleEn', 'descriptionAr', 'descriptionEn'] as const) {
      if (!treatAllProvided && data?.[k] === undefined) continue;
      (sale as any)[k] = normalizeTranslationValue(data?.[k]);
    }
  }

  /**
   * PHASE 8B-2 — sauvegarde ATOMIQUE d'une vente + historisation des traductions
   * réellement modifiées (entité + content_translation_history + miroir
   * activity_logs dans une seule transaction ; rollback si l'historisation
   * échoue). `save` simple si aucune traduction n'a changé (ou service de
   * traçabilité absent en test unitaire).
   */
  private async saveSaleWithTranslationAudit(
    sale: Sale,
    before: TranslationSource,
    actor?: TranslationActor | null,
  ): Promise<Sale> {
    const after = this.saleTranslations(sale);
    const entries = this.translationHistory
      ? this.translationHistory.diffEntries(
          'sale',
          sale.id || '00000000-0000-0000-0000-000000000000',
          before,
          after,
          actor,
          sale.status,
        )
      : [];
    if (!entries.length || !this.translationHistory) {
      return this.salesRepository.save(sale);
    }
    const svc = this.translationHistory;
    return this.dataSource.transaction(async (m) => {
      const saved = await m.save(sale);
      await svc.recordMany(
        m,
        entries.map((e) => ({ ...e, entityId: saved.id })),
      );
      return saved;
    });
  }

  /**
   * KYC par vente (RG-kyc-encherir) : met à jour UNIQUEMENT `kyc_mode`
   * (inherit | required | not_required). Champ opérationnel, autorisé même sur
   * vente publiée/active (pas soumis à l'immuabilité légale du contenu).
   */
  async setKycMode(id: string, mode: string) {
    const allowed = ['inherit', 'required', 'not_required'];
    const m = String(mode || '').trim();
    if (!allowed.includes(m)) {
      throw new BadRequestException(
        'Mode KYC invalide (inherit | required | not_required).',
      );
    }
    const rows = await this.dataSource.query(
      `UPDATE mazadtn.sales
         SET kyc_mode = $2, updated_at = NOW()
       WHERE id = $1 AND deleted_at IS NULL
       RETURNING id, kyc_mode`,
      [id, m],
    );
    if (!rows?.length) throw new NotFoundException('Vente introuvable');
    return { id: rows[0].id, kyc_mode: rows[0].kyc_mode };
  }

  /**
   * F0.1 — Construit les termes financiers résolus depuis un payload de
   * création/modification de vente (`CreateSaleDto`/`UpdateSaleDto`, camelCase),
   * en fonction du rôle de l'acteur. Lève une erreur métier si les termes saisis
   * sont invalides (bornes, cohérence, justification). PURE — pas d'effet DB.
   */
  private buildFinancialTerms(data: any, actor?: any) {
    const role = String(actor?.role || (data as any)?.createdByRole || '').toLowerCase();
    const resolved = resolveCreateTerms(
      {
        platformCommissionPercent: data?.platformCommissionPercent,
        bailiffCommissionType: data?.bailiffCommissionType,
        bailiffCommissionPercent: data?.bailiffCommissionPercent,
        bailiffCommissionFixedTtc: data?.bailiffCommissionFixedTtc,
        bailiffCommissionJustification: data?.bailiffCommissionJustification,
      },
      role,
    );
    // Validation métier explicite (toujours, mais inoffensive sur payload legacy).
    validateSaleFinancialTerms({
      ...resolved,
      bailiffCommissionJustification: data?.bailiffCommissionJustification ?? null,
    });
    return resolved;
  }

  /**
   * PHASE 3D : capture un snapshot complet de la vente (titre, statut,
   * dates, vendeur, deposit, etc.) — utilisé comme payload pour
   * VersioningService.createSaleVersion.
   *
   * On NE serialise PAS les lots ici (lot a son propre versioning).
   * Les références (sale_reference) sont enrichies si présentes.
   */
  private buildSaleSnapshot(
    sale: Sale,
    extra?: Record<string, any>,
  ): Record<string, any> {
    return {
      id: sale.id,
      title: sale.title,
      slug: sale.slug,
      description: sale.description,
      status: sale.status,
      saleType: sale.saleType,
      sellerName: sale.sellerName,
      sellerType: (sale as any).sellerType ?? null,
      startsAt: sale.startsAt ? new Date(sale.startsAt).toISOString() : null,
      endsAt: sale.endsAt ? new Date(sale.endsAt).toISOString() : null,
      depositAmount: (sale as any).depositAmount ?? null,
      isFeatured: !!(sale as any).isFeatured,
      createdBy: (sale as any).createdBy ?? null,
      createdByRole: (sale as any).createdByRole ?? null,
      assignedBailiffId: (sale as any).assignedBailiffId ?? null,
      bailiffOfficeId: (sale as any).bailiffOfficeId ?? null,
      ...(extra || {}),
    };
  }

  /**
   * PHASE 3D : enregistre une version dans sale_versions. Best-effort —
   * une erreur de versioning ne doit JAMAIS faire échouer le workflow
   * principal (le log applicatif est plus important que la trace).
   */
  private async safeCreateSaleVersion(args: {
    sale: Sale;
    eventType:
      | 'created'
      | 'updated'
      | 'published'
      | 'cancelled'
      | 'returned'
      | 'deleted'
      | 'snapshot';
    actor?: any;
    reason?: string;
    metadata?: Record<string, any>;
  }): Promise<void> {
    if (!this.versioningService) return;
    try {
      await this.versioningService.createSaleVersion({
        entityId: args.sale.id,
        payload: this.buildSaleSnapshot(args.sale),
        eventType: args.eventType,
        actor: args.actor,
        reason: args.reason,
        metadata: args.metadata,
      });
    } catch (err: any) {
      // Log only — ne propage pas pour ne pas casser le workflow critique

      console.error(
        `[SalesService] safeCreateSaleVersion failed for sale=${args.sale.id} event=${args.eventType}: ${err?.message}`,
      );
    }
  }

  /** Enrich sale objects with their auto-generated reference from sale_references table */
  private async enrichWithReference(sales: Sale[]): Promise<any[]> {
    if (!sales.length) return [];
    const saleIds = sales.map((s) => s.id);
    const refs = await this.dataSource.query(
      `SELECT sale_id, sale_number,
              'V-' || LPAD(sale_number::text, 4, '0') AS reference
       FROM mazadtn.sale_references
       WHERE sale_id = ANY($1::uuid[])`,
      [saleIds],
    );
    const refMap = new Map(refs.map((r: any) => [String(r.sale_id), r]));

    // Nom du RESPONSABLE (créateur) de la vente — résolu created_by → users.
    // Affiché dans le panneau « Détails de la vente » (admin). Pour les ventes créées
    // par un superviseur, c'est donc le nom du superviseur qui apparaît.
    const creatorIds = Array.from(
      new Set(sales.map((s) => (s as any).createdBy).filter(Boolean).map(String)),
    );
    const nameMap = new Map<string, string>();
    if (creatorIds.length) {
      try {
        const users = await this.dataSource.query(
          `SELECT id,
                  COALESCE(NULLIF(TRIM(CONCAT_WS(' ', first_name, last_name)), ''), email) AS name
             FROM mazadtn.users
            WHERE id = ANY($1::uuid[])`,
          [creatorIds],
        );
        for (const u of users) nameMap.set(String(u.id), u.name);
      } catch {
        /* best-effort : nom omis si la résolution échoue */
      }
    }

    return sales.map((sale) => {
      const ref = refMap.get(String(sale.id)) as any;
      const createdByName =
        nameMap.get(String((sale as any).createdBy)) ?? null;
      return {
        ...sale,
        saleNumber: ref?.sale_number ?? null,
        reference: ref?.reference ?? null,
        createdByName,
      };
    });
  }

  async findAll(actor?: any): Promise<any[]> {
    const roleLower = String(actor?.role || '').toLowerCase();
    const isSupervisor = roleLower === 'supervisor';
    const isBailiff = isBailiffRole(roleLower);
    const actorUserId = actor?.sub || actor?.id || null;

    let sales: Sale[];

    // PHASE 3E : filtre soft-deleted partout (deleted_at IS NULL).
    if (isSupervisor && actorUserId) {
      const saleIds = await this.getSupervisorSaleIds(actorUserId);
      if (!saleIds.length) return [];
      sales = await this.salesRepository
        .createQueryBuilder('sale')
        .where('sale.id IN (:...ids)', { ids: saleIds })
        .andWhere('sale.deletedAt IS NULL')
        .orderBy('sale.createdAt', 'DESC')
        .getMany();
    } else if (isBailiff && actorUserId) {
      const saleIds = await this.getBailiffSaleIds(actorUserId);
      if (!saleIds.length) return [];
      sales = await this.salesRepository
        .createQueryBuilder('sale')
        .where('sale.id IN (:...ids)', { ids: saleIds })
        .andWhere('sale.deletedAt IS NULL')
        .orderBy('sale.createdAt', 'DESC')
        .getMany();
    } else {
      sales = await this.salesRepository.find({
        where: { deletedAt: null as any },
        order: { createdAt: 'DESC' },
      });
    }

    if (!sales.length) return [];

    const enriched = await this.enrichWithReference(sales);

    // Count real lots per sale
    const saleIds2 = sales.map((s) => s.id);
    const lotCounts = await this.dataSource.query(
      `SELECT sale_id, COUNT(*)::int AS cnt
       FROM mazadtn.lots
       WHERE sale_id = ANY($1::uuid[])
       GROUP BY sale_id`,
      [saleIds2],
    );
    const countMap = new Map(
      lotCounts.map((r: any) => [String(r.sale_id), Number(r.cnt)]),
    );

    return enriched.map((s) => ({
      ...s,
      lotsCount: countMap.get(String(s.id)) ?? 0,
    }));
  }

  /** Returns sale IDs accessible to this supervisor (via assigned sellers or direct creation) */
  private async getSupervisorSaleIds(
    supervisorUserId: string,
  ): Promise<string[]> {
    // P0-1 (pSupAccess port) — branche additionnelle GATÉE par flag (OFF par
    // défaut) : ventes créées DIRECTEMENT dans `sales` par un huissier dont le
    // compte seller est rattaché à ce superviseur (via supervisor_sellers).
    // Couvre les ventes huissier que le chemin seller_sales ne voit pas.
    const linkedBailiffUnion = this.bailiffSupervisorLinkEnabled()
      ? `
       UNION
       SELECT s.id AS sale_id
       FROM mazadtn.sales s
       JOIN mazadtn.sellers sel2 ON sel2.user_id = s.created_by
       JOIN mazadtn.supervisor_sellers ss2 ON ss2.seller_id = sel2.id
       WHERE ss2.supervisor_user_id = $1`
      : '';
    // Sales from assigned sellers (via seller_sales → sellers → supervisor_sellers)
    const rows = await this.dataSource.query(
      `SELECT DISTINCT ssal.real_sale_id AS sale_id
       FROM mazadtn.supervisor_sellers ss
       JOIN mazadtn.sellers sel ON sel.id = ss.seller_id
       JOIN mazadtn.seller_sales ssal ON ssal.seller_user_id = sel.user_id
       WHERE ss.supervisor_user_id = $1
         AND ssal.real_sale_id IS NOT NULL
       UNION
       SELECT id AS sale_id
       FROM mazadtn.sales
       WHERE created_by = $1${linkedBailiffUnion}`,
      [supervisorUserId],
    );
    return rows.map((r: any) => String(r.sale_id));
  }

  /**
   * P0-1 — Flag (OFF par défaut) gouvernant le portage des patches runtime
   * upc (soumission 'pending' + auto-link huissier→superviseur) et pSupAccess
   * (visibilité superviseur des ventes huissier rattachées). En production, à
   * passer à `true` au moment du retrait du patch runtime correspondant.
   */
  private bailiffSupervisorLinkEnabled(): boolean {
    return (
      (process.env.BAILIFF_SUPERVISOR_LINK_ENABLED || 'false').toLowerCase() ===
      'true'
    );
  }

  /**
   * FLOW_B — garantit que le compte seller du huissier est rattaché à UN superviseur,
   * pour que ses ventes soient visibles/validables (via supervisor_sellers).
   *
   * RÈGLE MÉTIER (user, 2026-07-17) : **c'est l'ADMIN qui assigne le superviseur**
   * (endpoints existants `POST/DELETE /supervisors/:supervisorId/sellers`).
   * ⇒ Toute assignation existante FAIT AUTORITÉ : on n'y touche jamais.
   *
   * Le rattachement automatique au 1er superviseur n'est plus qu'un **filet de sécurité**
   * pour les huissiers qu'aucun admin n'a encore assignés — sans lui, la vente n'apparaîtrait
   * chez AUCUN superviseur (orpheline, donc impubliable).
   *
   * BUG CORRIGÉ (2026-07-17) : l'ancien contrôle ne testait que la paire (1er superviseur,
   * vendeur). Si l'admin rattachait l'huissier au superviseur B, ce test ne le voyait pas et
   * insérait EN PLUS le 1er superviseur → l'huissier se retrouvait rattaché à DEUX
   * superviseurs et la vente apparaissait chez les deux.
   *
   * Best-effort : n'échoue jamais la soumission.
   */
  private async autoLinkBailiffToSupervisor(
    bailiffUserId: string,
  ): Promise<void> {
    if (!bailiffUserId) return;
    try {
      let sel = await this.dataSource.query(
        `SELECT id FROM mazadtn.sellers WHERE user_id = $1 LIMIT 1`,
        [bailiffUserId],
      );
      if (!sel.length) {
        sel = await this.dataSource.query(
          `INSERT INTO mazadtn.sellers (user_id, created_at, updated_at)
           VALUES ($1, NOW(), NOW()) RETURNING id`,
          [bailiffUserId],
        );
      }
      const sellerId = sel[0]?.id;
      if (!sellerId) return;

      // ── L'assignation de l'admin prime : ce vendeur est-il DÉJÀ rattaché à un
      //    superviseur, QUEL QU'IL SOIT ? Si oui → on ne touche à rien.
      const alreadyLinked = await this.dataSource.query(
        `SELECT 1 FROM mazadtn.supervisor_sellers WHERE seller_id = $1 LIMIT 1`,
        [sellerId],
      );
      if (alreadyLinked.length) return;

      // ── Filet de sécurité : aucun rattachement → 1er superviseur (sinon vente orpheline).
      const sup = await this.dataSource.query(
        `SELECT id FROM mazadtn.users WHERE LOWER(role) = 'supervisor' ORDER BY created_at LIMIT 1`,
      );
      if (!sup.length) return;
      const supId = sup[0].id;
      await this.dataSource.query(
        `INSERT INTO mazadtn.supervisor_sellers (supervisor_user_id, seller_id, assigned_by)
         VALUES ($1, $2, $1)
         ON CONFLICT (supervisor_user_id, seller_id) DO NOTHING`,
        [supId, sellerId],
      );
    } catch (err: any) {
      // best-effort — ne casse jamais la soumission de la vente
      console.error(`[FLOW_B][auto-link] ${err?.message}`);
    }
  }

  /**
   * Returns sale IDs accessible to a bailiff (huissier) :
   *  - ventes créées par lui (sales.created_by = userId)
   *  - ventes en cours de révision juridique pour ce huissier
   *    (legal_reviews.bailiff_id = userId, status non terminal)
   *  - ventes assignées directement (sales.assigned_bailiff_id = userId)
   *  - ventes liées au cabinet du huissier (sales.bailiff_office_id = office)
   */
  private async getBailiffSaleIds(bailiffUserId: string): Promise<string[]> {
    // PHASE 3E (fix soft-delete) : on exclut les ventes soft-deleted DÈS LA
    // SOURCE (SQL brut), et pas seulement via le .andWhere() du QueryBuilder
    // dans findAll(). Sans ce filtre, une vente supprimée créée par l'huissier
    // réapparaissait dans /sales/admin/list (section « En préparation » + la
    // liste « Vente associée » de la modale d'ajout de lot), et son ID, une
    // fois sélectionné, provoquait « La vente sélectionnée est introuvable »
    // côté lots.service (findOne filtre les soft-deleted → null).
    const rows = await this.dataSource.query(
      `(
        SELECT id AS sale_id
        FROM mazadtn.sales
        WHERE created_by = $1
          AND deleted_at IS NULL
      )
      UNION
      (
        SELECT lr.sale_id
        FROM mazadtn.legal_reviews lr
        JOIN mazadtn.sales s ON s.id = lr.sale_id
        WHERE lr.bailiff_id = $1
          AND s.deleted_at IS NULL
      )
      UNION
      (
        SELECT s.id AS sale_id
        FROM mazadtn.sales s
        WHERE s.assigned_bailiff_id = $1
          AND s.deleted_at IS NULL
      )
      UNION
      (
        SELECT s.id AS sale_id
        FROM mazadtn.sales s
        JOIN mazadtn.users u ON u.id = $1
        WHERE u.bailiff_office_id IS NOT NULL
          AND s.bailiff_office_id = u.bailiff_office_id
          AND s.deleted_at IS NULL
      )`,
      [bailiffUserId],
    );
    return (rows || []).map((r: any) => String(r.sale_id));
  }

  /** Throws ForbiddenException if the supervisor cannot access this sale */
  private async assertSupervisorCanAccessSale(
    supervisorUserId: string,
    saleId: string,
  ): Promise<void> {
    const ids = await this.getSupervisorSaleIds(supervisorUserId);
    if (!ids.includes(saleId)) {
      throw new ForbiddenException(
        "Vous n'êtes pas autorisé à gérer cette vente.",
      );
    }
  }

  private async findOneEntity(id: string): Promise<Sale> {
    // PHASE 3E : par défaut, on exclut les soft-deleted (deleted_at IS NULL).
    // Les call sites qui ont besoin de voir les ventes supprimées (audit
    // trail, restoration future) devront utiliser un findOneWithDeleted dédié.
    //
    // Accepte UUID OU slug : les liens publics/partagés pointent vers le slug de
    // vente (ex. « vente-xxx-1792... »). Sans ce garde, un slug atteignait un
    // `WHERE id = <slug>` typé uuid → QueryFailedError 500. On route vers la
    // bonne colonne selon le format du paramètre (→ 404 propre si introuvable).
    const key = String(id ?? '').trim();
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
    const where = isUuid
      ? ({ id: key, deletedAt: null as any } as any)
      : ({ slug: key, deletedAt: null as any } as any);
    const sale = await this.salesRepository.findOne({ where });
    if (!sale) throw new NotFoundException('Vente introuvable');
    return sale;
  }

  async findOne(id: string, actor?: any): Promise<any> {
    const sale = await this.findOneEntity(id);
    // À partir d'ici on utilise TOUJOURS sale.id (UUID réel) et non le paramètre
    // d'URL brut, qui peut être un slug (voir findOneEntity).
    // Périmètre superviseur (règle métier) : un superviseur ne peut consulter que
    // les ventes créées par lui ou par ses vendeurs → 403 sinon. Admin/super_admin
    // et public (buyer/anonyme) non concernés. Défense en profondeur : la liste est
    // déjà scopée ; ce garde couvre l'accès direct par UUID.
    if (actor && String(actor.role || '').toLowerCase() === 'supervisor') {
      await this.assertSupervisorCanAccessSale(String(actor.sub || actor.id || ''), sale.id);
    }
    const [enriched] = await this.enrichWithReference([sale]);
    // kyc_mode n'est pas mappé sur l'entité Sale (colonne gérée en raw SQL, même
    // logique que caution_enabled) → on l'ajoute à la réponse pour l'admin.
    const kycRows = await this.dataSource.query(
      `SELECT kyc_mode FROM mazadtn.sales WHERE id = $1 LIMIT 1`,
      [sale.id],
    );
    return { ...enriched, kyc_mode: kycRows?.[0]?.kyc_mode ?? 'inherit' };
  }

  /**
   * Résout une vente par UUID OU par slug (public). Utilisé par la page publique
   * de vente `/vente/:key` (SEO) : les URLs canoniques/sitemap utilisent le slug.
   * Miroir de LotsService.findByIdOrSlug.
   */
  async findByIdOrSlug(key: string, actor?: any): Promise<any> {
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        String(key || ''),
      );
    let id = key;
    if (!isUuid) {
      const rows = await this.dataSource.query(
        `SELECT id FROM mazadtn.sales WHERE slug = $1 AND deleted_at IS NULL LIMIT 1`,
        [key],
      );
      if (!rows?.[0]?.id) throw new NotFoundException('Vente introuvable');
      id = rows[0].id;
    }
    return this.findOne(id, actor);
  }

  /** Valide que la durée d'une Vente Flash ne dépasse pas 2 heures */
  private validateFlashDuration(
    startsAt: Date | null,
    endsAt: Date | null,
  ): void {
    if (!startsAt || !endsAt) return;
    const durationMs = endsAt.getTime() - startsAt.getTime();
    const twoHoursMs = 2 * 60 * 60 * 1000;
    if (durationMs <= 0) {
      throw new BadRequestException(
        'La date de fin doit être postérieure à la date de début.',
      );
    }
    if (durationMs > twoHoursMs) {
      throw new BadRequestException(
        'Une Vente Flash ne peut pas dépasser 2 heures. Réduisez la durée ou choisissez le type "Standard".',
      );
    }
  }

  async create(data: any, actor?: any): Promise<any> {
    // F0.1 — valide les termes financiers AVANT toute écriture (rejet précoce).
    const financialTerms = this.buildFinancialTerms(data, actor);

    const saleType = String(data?.saleType || 'standard')
      .toLowerCase()
      .trim();

    const sale = new Sale();
    sale.title = String(data?.title || '').trim();
    // Add timestamp suffix to guarantee slug uniqueness (slug column has unique constraint)
    sale.slug =
      String(data?.slug || '').trim() || `${slugify(sale.title)}-${Date.now()}`;
    sale.description = data?.description ? String(data.description) : null;
    sale.sellerName = data?.sellerName ? String(data.sellerName) : null;
    // Vendeur rattaché (sellers.id) — les lots hériteront de ce vendeur par défaut.
    sale.sellerId = data?.sellerId ? String(data.sellerId).trim() : null;
    // Override commission au niveau vente (admin/superviseur) : si activé, `platformCommissionPercent`
    // sera le taux gelé sur TOUS les lots à la publication (sinon taux par catégorie).
    sale.commissionOverrideEnabled = data?.commissionOverrideEnabled === true;
    sale.commissionOverridePercent =
      sale.commissionOverrideEnabled && data?.platformCommissionPercent != null
        ? String(data.platformCommissionPercent)
        : null;
    sale.status = 'preparation'; // All new sales start in preparation
    sale.startsAt = data?.startsAt ? new Date(data.startsAt) : null;
    sale.endsAt = data?.endsAt ? new Date(data.endsAt) : null;
    sale.depositAmount =
      data?.depositAmount != null ? String(data.depositAmount) : null;
    sale.isFeatured = !!data?.isFeatured;
    sale.saleType = saleType;
    sale.createdBy = actor?.sub || actor?.id || null;
    // QW4 : trace le rôle au moment de la création — distingue Flow A vs Flow B
    sale.createdByRole = String(actor?.role || '').toLowerCase() || null;

    // Validation spécifique Vente Flash
    if (saleType === 'flash') {
      this.validateFlashDuration(sale.startsAt, sale.endsAt);
    }

    // PHASE 8B-2 — variantes multilingues facultatives + historisation atomique
    // des valeurs initiales (toutes clés « fournies » en création).
    this.applySaleTranslations(sale, data, true);
    const savedSale = await this.saveSaleWithTranslationAudit(
      sale,
      { titleAr: null, titleEn: null, descriptionAr: null, descriptionEn: null },
      actor,
    );

    // Register in sale_references to get an auto-sequential sale number
    await this.dataSource.query(
      `INSERT INTO mazadtn.sale_references (sale_id) VALUES ($1) ON CONFLICT DO NOTHING`,
      [savedSale.id],
    );

    // LIEN ESPACE VENDEUR — quand la vente est créée POUR un vendeur choisi
    // (superviseur/admin le sélectionne dans la liste déroulante ⇒ `sellerId` =
    // sellers.id), on crée sa « vue vendeur » (seller_sales) reliée à la vente réelle
    // (real_sale_id). Le vendeur voit alors la vente dans son espace et peut y
    // vérifier / ajouter des lots. Best-effort : ne casse JAMAIS la création.
    const chosenSellerId = data?.sellerId ? String(data.sellerId).trim() : '';
    if (chosenSellerId) {
      try {
        const sr = await this.dataSource.query(
          `SELECT sel.user_id,
                  COALESCE(NULLIF(TRIM(sel.display_name), ''), NULLIF(TRIM(sel.company_name), ''), u.email) AS name,
                  sel.seller_type
             FROM mazadtn.sellers sel
             LEFT JOIN mazadtn.users u ON u.id = sel.user_id
            WHERE sel.id = $1
            LIMIT 1`,
          [chosenSellerId],
        );
        const sellerUserId = sr?.[0]?.user_id || null;
        const sName = sr?.[0]?.name || savedSale.sellerName || null;
        const sType = sr?.[0]?.seller_type || (data?.sellerType || null);
        if (sellerUserId) {
          await this.dataSource.query(
            `INSERT INTO mazadtn.seller_sales
               (id, seller_user_id, title, description, start_at, end_at,
                location_city, location_governorate, status, seller_name, seller_type,
                caution_amount, caution_enabled, currency, real_sale_id, created_at, updated_at)
             VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, 'preparation', $8, $9,
                     $10, $11, 'TND', $12, NOW(), NOW())`,
            [
              sellerUserId,
              savedSale.title,
              savedSale.description,
              savedSale.startsAt,
              savedSale.endsAt,
              data?.locationCity || null,
              data?.locationGouvernorat || null,
              sName,
              sType,
              savedSale.depositAmount != null ? Number(savedSale.depositAmount) : 0,
              !!data?.depositRequired,
              savedSale.id,
            ],
          );
          // Synchronise le nom vendeur canonique sur la vente réelle (affichage cohérent).
          if (sName && sName !== savedSale.sellerName) {
            savedSale.sellerName = sName;
            await this.salesRepository.update(savedSale.id, { sellerName: sName } as any);
          }
        }
      } catch {
        /* non bloquant : la vente réelle reste créée même si le lien vendeur échoue */
      }
    }

    // PHASE 3D : snapshot baseline version 1 — capture l'état initial.
    await this.safeCreateSaleVersion({
      sale: savedSale,
      eventType: 'created',
      actor,
      reason: 'Création initiale de la vente',
    });

    // F0.1 — capture des conditions financières (gaté FINANCIAL_SETTLEMENT_ENGINE_ENABLED ;
    // no-op si OFF). Best-effort : ne doit JAMAIS casser la création de la vente.
    if (this.financialSettlement) {
      try {
        await this.financialSettlement.captureSaleTerms(
          savedSale.id,
          {
            platformCommissionPercent: financialTerms.platformCommissionPercent,
            bailiffCommissionType: financialTerms.bailiffCommissionType,
            bailiffCommissionPercent: financialTerms.bailiffCommissionPercent,
            bailiffCommissionFixedTtc: financialTerms.bailiffCommissionFixedTtc,
            ...( { bailiffCommissionJustification:
              financialTerms.bailiffCommissionJustification } as any ),
          },
          actor?.sub || actor?.id || null,
        );
      } catch {
        /* non bloquant — la création reste valide même si la capture échoue */
      }
    }

    const [enriched] = await this.enrichWithReference([savedSale]);
    return enriched;
  }

  /**
   * Statuts rendant la vente immuable (ni modification, ni suppression).
   *
   * QW2 (sprint hardening 2026-05-22) : étendu de ['closed','cancelled']
   * à tous les statuts post-validation/publication. Une vente publiée ou
   * active devient juridiquement infalsifiable — toute modification doit
   * passer par un workflow versionné (sale_versions, à venir PHASE 3).
   *
   * Statuts encore modifiables : draft / preparation / pending / submitted
   * / supervisor_review / legal_review / legal_correction_required /
   * legal_rejected / legal_approved / ready_to_publish.
   */
  // Source unique de vérité : src/common/sale-lock.ts (partagée avec les gardes de lots).
  // Contenu identique à la liste historique — aucun changement de comportement ici.
  private static readonly LOCKED_STATUSES = SALE_FULLY_LOCKED_STATUSES;

  /**
   * Champs critiques qu'on REFUSE même sur vente "encore modifiable",
   * pour éviter mass assignment via PATCH /sales/:id en attendant les DTO
   * stricts (QW6).
   */
  private static readonly FORBIDDEN_PATCH_FIELDS = [
    'createdBy',
    'created_by',
    'createdByRole',
    'created_by_role',
    'assignedBailiffId',
    'assigned_bailiff_id',
    'bailiffOfficeId',
    'bailiff_office_id',
    'publicationHash',
    'publication_hash',
    'integrityHash',
    'integrity_hash',
    'id',
  ];

  async update(id: string, data: any, actor?: any): Promise<any> {
    const sale = await this.findOneEntity(id);

    // PHASE 8B-2 — état AVANT des variantes (pour l'historisation du diff réel).
    const translationsBefore = this.saleTranslations(sale);

    if (SalesService.LOCKED_STATUSES.includes(sale.status)) {
      throw new BadRequestException(
        `Cette vente (statut '${sale.status}') est verrouillée et ne peut plus être modifiée. ` +
          `Pour toute modification après publication/activation, créez une nouvelle version via le workflow versionné.`,
      );
    }

    // ── Gel du contenu pendant la révision juridique (règle métier 2026-07-17) ──
    // Dès l'assignation à l'huissier (sales.status='legal_review'), le contenu de la vente est
    // FIGÉ : seules les dates de début/fin restent modifiables (le superviseur les arbitre tant
    // que la vente n'est pas publiée). Après publication, le verrou total ci-dessus s'applique
    // (dates comprises).
    if (isSaleContentFrozen(sale.status)) {
      const refused = nonDateFields(data);
      if (refused.length > 0) {
        throw new BadRequestException(
          `Cette vente est en révision juridique : son contenu est verrouillé. ` +
            `Seules les dates de début/fin peuvent être modifiées. ` +
            `Champ(s) refusé(s) : ${refused.join(', ')}.`,
        );
      }
    }

    // QW6 light : refus mass assignment sur champs critiques.
    for (const f of SalesService.FORBIDDEN_PATCH_FIELDS) {
      if (data && Object.prototype.hasOwnProperty.call(data, f)) {
        throw new BadRequestException(
          `Le champ '${f}' ne peut pas être modifié via PATCH /sales/:id. ` +
            `Utilisez les endpoints dédiés (assign-bailiff, etc.).`,
        );
      }
    }

    const previousStatus = sale.status;

    // F0.1 — modification des termes financiers AVANT publication.
    // Le rôle provient de la vente (createdByRole) pour décider volontaire vs huissier.
    // Validé en amont (rejet précoce) ; capturé après le save (gaté, best-effort).
    let financialTermsUpdate: ReturnType<typeof resolveCreateTerms> | null = null;
    if (
      hasAnyFinancialInput({
        platformCommissionPercent: data?.platformCommissionPercent,
        bailiffCommissionType: data?.bailiffCommissionType,
        bailiffCommissionPercent: data?.bailiffCommissionPercent,
        bailiffCommissionFixedTtc: data?.bailiffCommissionFixedTtc,
        bailiffCommissionJustification: data?.bailiffCommissionJustification,
      })
    ) {
      financialTermsUpdate = this.buildFinancialTerms(
        data,
        { role: (sale as any).createdByRole },
      );
    }

    if (data?.title !== undefined) sale.title = String(data.title || '').trim();
    if (data?.slug !== undefined)
      sale.slug = String(data.slug || '').trim() || slugify(sale.title);
    if (data?.description !== undefined)
      sale.description = data.description ? String(data.description) : null;
    // PHASE 8B-2 — variantes multilingues (seulement si fournies).
    this.applySaleTranslations(sale, data, false);
    if (data?.sellerName !== undefined)
      sale.sellerName = data.sellerName ? String(data.sellerName) : null;
    if (data?.status !== undefined)
      sale.status = String(data.status || '')
        .trim()
        .toLowerCase();
    if (data?.startsAt !== undefined)
      sale.startsAt = data.startsAt ? new Date(data.startsAt) : null;
    if (data?.endsAt !== undefined)
      sale.endsAt = data.endsAt ? new Date(data.endsAt) : null;
    if (data?.depositAmount !== undefined)
      sale.depositAmount =
        data.depositAmount != null ? String(data.depositAmount) : null;
    if (data?.isFeatured !== undefined) sale.isFeatured = !!data.isFeatured;
    // Override commission (admin/superviseur) — modifiable tant que la vente n'est pas publiée.
    if (data?.commissionOverrideEnabled !== undefined) {
      sale.commissionOverrideEnabled = data.commissionOverrideEnabled === true;
      sale.commissionOverridePercent =
        sale.commissionOverrideEnabled && data?.platformCommissionPercent != null
          ? String(data.platformCommissionPercent)
          : null;
    }
    if (data?.saleType !== undefined)
      sale.saleType = String(data.saleType || 'standard')
        .toLowerCase()
        .trim();

    // Validation durée Vente Flash
    const effectiveSaleType = sale.saleType || 'standard';
    if (effectiveSaleType === 'flash') {
      this.validateFlashDuration(sale.startsAt ?? null, sale.endsAt ?? null);
    }

    // Guard : interdire de passer une vente à 'active' si la date de début est dans le futur
    // (exclure le cas où la vente était en 'upcoming' — ce statut est justement prévu pour les ventes futures)
    if (
      sale.status === 'active' &&
      previousStatus !== 'upcoming' &&
      sale.startsAt &&
      new Date(sale.startsAt) > new Date()
    ) {
      const localDate = new Date(sale.startsAt).toLocaleString('fr-TN', {
        timeZone: 'Africa/Tunis',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
      throw new BadRequestException(
        `Impossible d'activer cette vente : la date de début (${localDate}) est dans le futur. ` +
          `La vente sera activée automatiquement à cette date.`,
      );
    }

    // PHASE 8B-2 — save atomique + historisation du diff de traductions réel
    // (rollback si l'historisation échoue).
    await this.saveSaleWithTranslationAudit(sale, translationsBefore, actor);

    // Cascade status change to all non-terminal lots of this sale
    if (data?.status !== undefined && sale.status !== previousStatus) {
      await this.cascadeStatusToLots(id, sale.status);
    }

    // Cascade dates when admin updates them
    const datesChanged =
      data?.startsAt !== undefined || data?.endsAt !== undefined;
    if (datesChanged) {
      await this.cascadeDatesToLots(
        id,
        sale.startsAt ?? null,
        sale.endsAt ?? null,
      );
    }

    // F0.1 — capture des termes financiers modifiés (gaté ; refusé si déjà verrouillés
    // via captureSaleTerms ; best-effort : ne casse jamais la modification de la vente).
    if (financialTermsUpdate && this.financialSettlement) {
      try {
        await this.financialSettlement.captureSaleTerms(id, {
          platformCommissionPercent: financialTermsUpdate.platformCommissionPercent,
          bailiffCommissionType: financialTermsUpdate.bailiffCommissionType,
          bailiffCommissionPercent: financialTermsUpdate.bailiffCommissionPercent,
          bailiffCommissionFixedTtc: financialTermsUpdate.bailiffCommissionFixedTtc,
          ...( { bailiffCommissionJustification:
            financialTermsUpdate.bailiffCommissionJustification } as any ),
        });
      } catch {
        /* non bloquant */
      }
    }

    return this.findOne(id);
  }

  /** Supervisor/admin action: set sale to active and propagate to all its lots */
  /**
   * Garde-fou publication : refuse un titre se terminant par « (Copie) » —
   * vestige d'une duplication non renommée. Évite de publier « … (Copie) ».
   */
  private assertTitleNotCopy(sale: Sale): void {
    if (/\(\s*copie\s*\)\s*$/i.test(String(sale?.title || ''))) {
      throw new BadRequestException(
        'Le titre de la vente se termine par « (Copie) ». Renommez la vente (retirez « (Copie) ») avant de la publier.',
      );
    }
  }

  async activate(id: string, actor?: any): Promise<any> {
    const sale = await this.findOneEntity(id);
    this.assertTitleNotCopy(sale);

    // Guard: a sale must have at least one lot before it can be activated
    const lotCountRows = await this.dataSource.query(
      `SELECT COUNT(*)::int AS cnt FROM mazadtn.lots WHERE sale_id = $1`,
      [id],
    );
    const lotCount = Number(lotCountRows[0]?.cnt ?? 0);
    if (lotCount === 0) {
      throw new BadRequestException(
        "Impossible d'activer cette vente : elle ne contient aucun lot.",
      );
    }

    // Guard : chaque lot doit avoir un PRIX DE DÉPART > 0 avant publication.
    await this.assertLotsHaveStartingPrice(id);

    // Guard : date de début dans le futur
    if (sale.startsAt && new Date(sale.startsAt) > new Date()) {
      const localDate = new Date(sale.startsAt).toLocaleString('fr-TN', {
        timeZone: 'Africa/Tunis',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
      throw new BadRequestException(
        `Impossible d'activer cette vente : la date de début (${localDate}) est dans le futur. ` +
          `La vente sera activée automatiquement à cette date.`,
      );
    }

    // GATE huissier : une vente créée par un superviseur doit être validée par un
    // huissier avant d'être rendue publique (admin override ; cron/système exempté).
    await this.assertBailiffValidatedForSupervisorSale(sale, actor);

    // PALIER 3.0.3 Inc.1b — gel par lot AVANT activation (gaté ; fail-closed si ON)
    await this.freezeLotFinancialsAtPublication(id);

    sale.status = 'active';
    await this.salesRepository.save(sale);
    await this.cascadeStatusToLots(id, 'active');
    await this.cascadeDatesToLots(
      id,
      sale.startsAt ?? null,
      sale.endsAt ?? null,
    );

    // F0.1 — fige les conditions financières à l'activation (gaté ; best-effort).
    await this.lockFinancialTerms(id);

    // G1.0 — Événement Growth (SHADOW, fire-and-forget)
    emitGrowth(this.eventEmitter, 'sale.published', { saleId: sale.id, saleType: sale.saleType ?? 'standard', via: 'activate' }, (sale as any).createdBy ?? null);

    return this.findOne(id);
  }

  /**
   * Rouvre une vente ANNULÉE pour correction (réversible) → statut 'preparation'.
   * Seule transition autorisée depuis 'cancelled' (sinon verrouillé). La vente
   * redevient modifiable/visible ; lots non terminaux remis en 'draft'.
   */
  async reopen(id: string, actor?: any): Promise<any> {
    const sale = await this.findOneEntity(id);
    if (sale.status !== 'cancelled') {
      throw new BadRequestException(
        `Seule une vente annulée peut être rouverte (statut actuel : '${sale.status}').`,
      );
    }
    if (String(actor?.role || '').toLowerCase() === 'supervisor') {
      await this.assertSupervisorCanAccessSale(String(actor.sub || actor.id), id);
    }
    sale.status = 'preparation';
    await this.salesRepository.save(sale);
    await this.dataSource.query(
      `UPDATE mazadtn.lots SET status = 'draft', updated_at = NOW()
       WHERE sale_id = $1 AND status NOT IN ('sold', 'unsold', 'closed')`,
      [id],
    );
    await this.dataSource
      .query(
        `UPDATE mazadtn.seller_sales SET status = 'preparation', updated_at = NOW()
         WHERE real_sale_id = $1`,
        [id],
      )
      .catch(() => {});
    return this.findOne(id);
  }

  /**
   * GATE juridique : une vente créée par un SUPERVISEUR ne peut devenir publique
   * (active/upcoming) qu'après validation d'un HUISSIER (legal_review 'published').
   * - admin/super_admin : override.  - système (cron, sans acteur) : exempté.
   * - ventes non créées par un superviseur : non concernées.
   */
  private async assertBailiffValidatedForSupervisorSale(
    sale: any,
    actor?: any,
  ): Promise<void> {
    if (!actor) return;
    const role = String(actor?.role || '').toLowerCase();
    if (['admin', 'super_admin', 'superadmin', 'administrator'].includes(role)) return;
    const createdBySupervisor =
      String((sale as any).createdByRole || '').toLowerCase() === 'supervisor';
    if (!createdBySupervisor) return;
    const rows = await this.dataSource
      .query(
        `SELECT status FROM mazadtn.legal_reviews WHERE sale_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [sale.id],
      )
      .catch(() => []);
    const latest = rows?.[0];
    if (!latest || latest.status !== 'published') {
      throw new BadRequestException(
        `Cette vente doit d'abord être validée par un huissier avant d'être publiée. ` +
          `Utilisez le bouton « Soumettre huissier » pour l'envoyer en validation juridique, ` +
          `puis publiez-la une fois que l'huissier l'a validée.`,
      );
    }
  }

  /**
   * F0.1 — verrouille les termes financiers d'une vente à la publication/activation
   * (gaté FINANCIAL_SETTLEMENT_ENGINE_ENABLED ; no-op si OFF). Best-effort : ne doit
   * JAMAIS faire échouer la publication.
   */
  private async lockFinancialTerms(saleId: string): Promise<void> {
    if (!this.financialSettlement) return;
    try {
      await this.financialSettlement.lockSaleTerms(saleId);
    } catch {
      /* non bloquant */
    }
  }

  /**
   * PALIER 3.0.3 Inc.1b — GEL PAR LOT (V2) À LA PUBLICATION MANUELLE, fail-closed.
   * Miroir de PaymentsService.freezeSalePublication pour les chemins activate/
   * supervisorPublish. Résout le taux vendeur V2 de CHAQUE lot publiable puis fige un
   * snapshot immuable (orchestrateur atomique). À la clôture, le settlement lit
   * EXCLUSIVEMENT ce snapshot (cf. createSettlementForLot, gel imposé).
   *  - COMMISSION_FREEZE_ENFORCED OFF (prod actuelle) → NO-OP : publication INCHANGÉE.
   *  - ON → catégorie non résoluble ⇒ throw ⇒ publication ABANDONNÉE (fail-closed).
   *    Appelé AVANT le passage des lots en 'active'/'upcoming' → aucun lot enchérissable
   *    sans conditions figées. Atomique (transaction) : aucun snapshot partiel.
   */
  private async freezeLotFinancialsAtPublication(saleId: string): Promise<void> {
    if (!this.financialSettlement?.isFreezeEnforced?.()) return;
    if (!this.commissionEngine?.isV2Official?.()) return;
    const lots: any[] = await this.dataSource.query(
      `SELECT id, category_id, seller_id
         FROM mazadtn.lots
        WHERE sale_id = $1 AND deleted_at IS NULL
          AND status NOT IN ('sold','unsold','closed','cancelled','rejected')`,
      [saleId],
    );
    if (lots.length === 0) return;

    // Override VENTE (admin/superviseur) : si activé, on gèle le taux de la vente sur TOUS
    // les lots (au lieu du taux par catégorie). Lu directement sur la table sales.
    const saleRow = (
      await this.dataSource.query(
        `SELECT commission_override_enabled, commission_override_percent
           FROM mazadtn.sales WHERE id = $1 LIMIT 1`,
        [saleId],
      )
    )?.[0];
    const overrideOn = saleRow?.commission_override_enabled === true;
    const overrideRate = Number(saleRow?.commission_override_percent);
    const useOverride = overrideOn && Number.isFinite(overrideRate);

    const inputs: any[] = [];
    for (const lot of lots) {
      let sellerRatePercent: number;
      let resolutionType: string;
      let pricingRuleId: any = null;
      let categoryUuid: any = lot.category_id;

      if (useOverride) {
        // Taux forcé au niveau vente → identique pour tous les lots.
        sellerRatePercent = overrideRate;
        resolutionType = 'SALE_OVERRIDE';
        pricingRuleId = null;
      } else {
        const v2: any = await this.commissionEngine.resolveSellerCommissionRule(lot.category_id ?? null);
        if (!v2 || v2.resolutionType === 'NONE' || v2.defaultConflict) {
          throw new BadRequestException({
            error: 'FINANCIAL_TERMS_LOCK_FAILED',
            message: `Publication vente ${saleId} refusée : lot ${lot.id} — taux vendeur V2 non résoluble.`,
          });
        }
        sellerRatePercent = Number(v2.sellerRatePercent);
        resolutionType = v2.resolutionType;
        pricingRuleId = v2.ruleId ?? null;
      }

      inputs.push({
        lotId: String(lot.id), saleId, sellerId: lot.seller_id ?? null,
        categoryUuid, pricingRuleId,
        resolutionType, sellerRatePercent,
        engineVersion: 'V2', frozenBy: 'publication',
      });
    }
    await this.dataSource.transaction(async (m) => {
      await this.financialSettlement!.freezeSaleLotsFinancials(inputs, m);
    });
  }

  /** Admin action: set sale to upcoming (À venir) for future sales */
  async setUpcoming(id: string, actor?: any): Promise<any> {
    const sale = await this.findOneEntity(id);
    this.assertTitleNotCopy(sale);

    if (SalesService.LOCKED_STATUSES.includes(sale.status)) {
      throw new BadRequestException(
        `Cette vente est clôturée et ne peut plus être modifiée.`,
      );
    }

    const actorRole = String(actor?.role || '').toLowerCase();
    const BAILIFF_ROLES_LOCAL = BAILIFF_ROLE_ALIASES;

    // QW1-FIX (2026-05-25): BAILIFF peut appeler upcoming seulement sur ses propres ventes
    if (BAILIFF_ROLES_LOCAL.includes(actorRole)) {
      const actorId = String(actor?.sub || actor?.id || '');
      if (!actorId || sale.createdBy !== actorId) {
        throw new ForbiddenException(
          `Accès refusé : seul le créateur de la vente peut la soumettre au superviseur.`,
        );
      }
    }

    const isSupervisor = actorRole === 'supervisor';
    if (isSupervisor) {
      await this.assertSupervisorCanAccessSale(
        String(actor.sub || actor.id),
        id,
      );
    }

    // La vente doit être dans un statut modifiable avant validation
    // (draft inclus depuis QW1-FIX 2026-05-25 pour permettre au BAILIFF de soumettre ses ventes)
    if (!['draft', 'pending', 'preparation'].includes(sale.status)) {
      throw new BadRequestException(
        `Seules les ventes en préparation ou en attente de validation peuvent être soumises.`,
      );
    }

    // Validation : la vente doit contenir au moins un lot
    const lotCountRows = await this.dataSource.query(
      `SELECT COUNT(*)::int AS cnt FROM mazadtn.lots WHERE sale_id = $1`,
      [id],
    );
    const lotCount = Number(lotCountRows[0]?.cnt ?? 0);
    if (lotCount === 0) {
      throw new BadRequestException(
        'La vente doit contenir au moins un lot avant validation.',
      );
    }

    // P0-1 (upc port) — Flow B : le huissier SOUMET au superviseur (statut
    // 'pending') au lieu de publier directement, et son compte seller est
    // auto-rattaché à un superviseur (visibilité). GATÉ par flag OFF par défaut
    // (OFF = comportement source actuel ; ON = comportement Sprint B / patch upc).
    if (
      this.bailiffSupervisorLinkEnabled() &&
      BAILIFF_ROLES_LOCAL.includes(actorRole)
    ) {
      sale.status = 'pending';
      await this.salesRepository.save(sale);
      await this.autoLinkBailiffToSupervisor(
        String(actor?.sub || actor?.id || ''),
      );
      // FLOW_B — « créer = valider » (règle métier 2026-07-17) : la validation juridique est
      // INHÉRENTE à la création par l'huissier ; il n'y a donc AUCUNE étape d'assignation.
      // Sans legal_review, supervisorPublish refuse la publication (« bypass NULL fermé »,
      // fix sécurité 2026-05-23) → le FLOW_B serait une impasse. On matérialise donc la
      // review ici, au moment de la soumission au superviseur.
      await this.ensureFlowBLegalReview(id, actor);
      return this.findOne(id);
    }

    // GATE huissier : vente créée par un superviseur → validation huissier requise
    // avant de la rendre publique (active/upcoming). Admin override ; système exempté.
    await this.assertBailiffValidatedForSupervisorSale(sale, actor);

    // Si la date de début est dans le futur → statut "À venir" (upcoming)
    // Si la date est passée ou aujourd'hui → statut "Active" directement
    const now = new Date();
    const startsAt = sale.startsAt ? new Date(sale.startsAt) : null;
    const newStatus = startsAt && startsAt > now ? 'upcoming' : 'active';

    // PALIER 3.0.3 Inc.1b — gel par lot AVANT publication (gaté ; fail-closed si ON)
    await this.freezeLotFinancialsAtPublication(id);

    sale.status = newStatus;
    await this.salesRepository.save(sale);
    await this.cascadeStatusToLots(id, newStatus);
    return this.findOne(id);
  }

  /**
   * FLOW_B — matérialise la révision juridique d'une vente créée PAR un huissier.
   *
   * Règle métier (user, 2026-07-17) : « l'huissier crée sa propre vente ET la valide ».
   * Sa CRÉATION vaut validation juridique → aucune assignation, donc **QW5 n'est jamais
   * sollicitée**. La review est écrite directement en 'published' pour que le superviseur
   * puisse publier via supervisorPublish (qui exige legal_review.status='published').
   *
   * ⚠️ `bailiff_id` reste VOLONTAIREMENT NULL : le renseigner avec le créateur déclencherait
   * la règle de conflit d'intérêt (LEGAL_BAILIFF_SELF_VALIDATION, critical+blocking) qui
   * détecte « créateur == validateur ». La traçabilité reste totale via sales.created_by
   * + workflow_type='FLOW_B'.
   *
   * Idempotent : ne crée rien si une review existe déjà (re-soumission).
   */
  private async ensureFlowBLegalReview(saleId: string, actor?: any): Promise<void> {
    try {
      const existing = await this.dataSource.query(
        `SELECT id FROM mazadtn.legal_reviews WHERE sale_id = $1 LIMIT 1`,
        [saleId],
      );
      if (existing?.length) return;

      const actorId = String(actor?.sub || actor?.id || '') || null;
      const note =
        "FLOW_B — vente créée par un huissier : la validation juridique est inhérente à la " +
        "création (aucune assignation, aucune auto-validation formelle). bailiff_id laissé NULL " +
        "pour ne pas déclencher la règle de conflit d'intérêt (QW5).";
      const rows = await this.dataSource.query(
        `INSERT INTO mazadtn.legal_reviews
           (sale_id, status, bailiff_id, notes, published_at, created_at, updated_at)
         VALUES ($1, 'published', NULL, $2, NOW(), NOW(), NOW())
         RETURNING id`,
        [saleId, note],
      );
      const reviewId = rows?.[0]?.id ?? null;

      // PV automatique (règle métier FLOW_B). Fire-and-forget, jamais bloquant :
      // la soumission ne doit pas échouer si la génération du PV échoue.
      if (this.legalDocumentService) {
        this.legalDocumentService
          .generatePv({
            actionType: 'legal_resubmit',
            saleId,
            legalReviewId: reviewId ?? undefined,
            generatedBy: actorId ?? actor?.email ?? 'system',
            generatedByRole: actor?.role ?? 'bailiff',
            generatedByEmail: actor?.email ?? null,
            contextSnapshot: { workflow: 'FLOW_B', reason: 'creation_vaut_validation' },
          } as any)
          .catch((e: any) =>
            console.error('[FLOW_B] PV non généré (non bloquant):', e?.message),
          );
      }
    } catch (e: any) {
      // Non bloquant : on ne fait pas échouer la soumission de l'huissier.
      console.error('[FLOW_B] ensureFlowBLegalReview:', e?.message);
    }
  }

  /** Superviseur ou admin renvoie une vente au vendeur pour correction */
  async returnToSeller(id: string, actor?: any, reason?: string): Promise<any> {
    const sale = await this.findOneEntity(id);

    if (SalesService.LOCKED_STATUSES.includes(sale.status)) {
      throw new BadRequestException(
        `Cette vente est clôturée et ne peut plus être modifiée.`,
      );
    }

    const isSupervisor =
      String(actor?.role || '').toLowerCase() === 'supervisor';
    if (isSupervisor) {
      await this.assertSupervisorCanAccessSale(
        String(actor.sub || actor.id),
        id,
      );
    }

    if (!['pending', 'preparation'].includes(sale.status)) {
      throw new BadRequestException(
        `Seules les ventes en attente ou en préparation peuvent être renvoyées au vendeur.`,
      );
    }

    sale.status = 'preparation';
    await this.salesRepository.save(sale);

    // Remettre les lots en brouillon (sauf les lots terminaux)
    await this.dataSource.query(
      `UPDATE mazadtn.lots SET status = 'draft', updated_at = NOW()
       WHERE sale_id = $1 AND status NOT IN ('sold', 'unsold', 'closed')`,
      [id],
    );

    // Synchroniser aussi dans seller_sales si lié
    await this.dataSource
      .query(
        `UPDATE mazadtn.seller_sales SET status = 'preparation', updated_at = NOW()
       WHERE real_sale_id = $1`,
        [id],
      )
      .catch(() => {
        /* seller_sales peut ne pas exister */
      });

    return { success: true, status: 'preparation', reason: reason || null };
  }

  /**
   * Superviseur valide une vente en attente : définit les dates et publie.
   * Propage le statut et les dates vers tous les lots non terminaux.
   */
  async supervisorPublish(
    id: string,
    data: { startsAt?: string; endsAt?: string },
  ): Promise<any> {
    const sale = await this.findOneEntity(id);
    this.assertTitleNotCopy(sale);

    if (sale.status !== 'pending') {
      throw new BadRequestException(
        'Seules les ventes en attente de validation peuvent être publiées par le superviseur.',
      );
    }

    // FIX CRITIQUE 2026-05-23 (Process Check audit #2) — Bypass NULL fermé :
    //   AVANT  : `if (latestLegal && ...)` → si latestLegal === null, condition
    //            false → publication PASSE sans aucune validation huissier.
    //   APRÈS  : `if (!latestLegal || latestLegal.status !== 'published')` →
    //            refus si absence OU statut non publié. Plus de bypass legacy.
    //
    // Conséquence : toute vente doit avoir une legal_review row avec status
    // 'published' AVANT publication. Les ventes legacy sans legal_review
    // doivent passer par /legal/sales/:id/assign puis /legal/sales/:id/supervisor-publish.
    const legalRows = await this.dataSource
      .query(
        `SELECT status FROM mazadtn.legal_reviews
         WHERE sale_id = $1
         ORDER BY created_at DESC
         LIMIT 1`,
        [id],
      )
      .catch(() => []);
    const latestLegal = legalRows?.[0];
    if (!latestLegal) {
      throw new BadRequestException(
        `Cette vente n'a pas encore été soumise au workflow de validation juridique. ` +
          `Avant publication, un superviseur doit assigner un huissier via ` +
          `POST /api/legal/sales/${id}/assign, puis le workflow huissier valide ` +
          `la vente via POST /api/legal/sales/${id}/supervisor-publish.`,
      );
    }
    if (latestLegal.status !== 'published') {
      throw new BadRequestException(
        `Cette vente est en révision juridique (statut: ${latestLegal.status}). ` +
          `La publication via /sales/:id/publish est interdite — utilisez le workflow ` +
          `huissier (POST /api/legal/sales/${id}/supervisor-publish) ou attendez ` +
          `la validation finale de l'huissier.`,
      );
    }

    // Guard: au moins un lot
    const lotCountRows = await this.dataSource.query(
      `SELECT COUNT(*)::int AS cnt FROM mazadtn.lots WHERE sale_id = $1`,
      [id],
    );
    if (Number(lotCountRows[0]?.cnt ?? 0) === 0) {
      throw new BadRequestException(
        'Impossible de publier cette vente : elle ne contient aucun lot.',
      );
    }

    // Garde-fou : chaque lot doit avoir un PRIX DE DÉPART > 0 avant publication.
    await this.assertLotsHaveStartingPrice(id);

    if (data?.startsAt) sale.startsAt = new Date(data.startsAt);
    if (data?.endsAt) sale.endsAt = new Date(data.endsAt);

    // Validation durée pour Vente Flash
    if ((sale.saleType || 'standard') === 'flash') {
      this.validateFlashDuration(sale.startsAt ?? null, sale.endsAt ?? null);
    }

    // PALIER 3.0.3 Inc.1b — gel par lot AVANT activation (gaté ; fail-closed si ON)
    await this.freezeLotFinancialsAtPublication(id);

    sale.status = 'active';
    await this.salesRepository.save(sale);

    // PHASE 3D : SNAPSHOT IMMUTABLE de la publication. Cette version
    // sert de PREUVE JURIDIQUE — c'est elle qui sera signée crypto
    // (PHASE 5) et exportée dans le Legal Evidence Package.
    // Inclut le compte de lots (les lots ont leur propre versioning).
    const lotsCount = await this.dataSource
      .query(
        `SELECT COUNT(*)::int AS cnt FROM mazadtn.lots WHERE sale_id = $1`,
        [id],
      )
      .then((r) => Number(r?.[0]?.cnt || 0))
      .catch(() => 0);
    await this.safeCreateSaleVersion({
      sale,
      eventType: 'published',
      reason:
        'Publication officielle de la vente (snapshot immutable preuve juridique)',
      metadata: {
        publishedVia: 'supervisor_publish_shortcut',
        lotsCount,
      },
    });

    // Cascade statut et dates vers les lots
    await this.cascadeStatusToLots(id, 'active');
    await this.cascadeDatesToLots(
      id,
      sale.startsAt ?? null,
      sale.endsAt ?? null,
    );

    // Synchroniser le statut dans seller_sales
    await this.dataSource.query(
      `UPDATE mazadtn.seller_sales
       SET status = 'active', start_at = $2, end_at = $3, updated_at = NOW()
       WHERE real_sale_id = $1`,
      [id, sale.startsAt ?? null, sale.endsAt ?? null],
    );

    // F0.1 — fige les conditions financières à la publication superviseur
    // (gaté FINANCIAL_SETTLEMENT_ENGINE_ENABLED ; no-op si OFF ; best-effort).
    await this.lockFinancialTerms(id);

    // Sprint A — fige les snapshots de commission à la publication
    // (gaté COMMISSION_ENGINE_V2_ENABLED ; no-op si OFF). Best-effort : ne doit
    // JAMAIS casser la publication d'une vente.
    if (this.commissionEngine) {
      try {
        await this.commissionEngine.snapshotSaleLots(
          id,
          (sale as any).createdBy ?? null,
        );
      } catch {
        /* non bloquant — la publication reste valide même si le snapshot échoue */
      }
    }

    // G1.0 — Événement Growth (SHADOW, fire-and-forget)
    emitGrowth(this.eventEmitter, 'sale.published', { saleId: sale.id, saleType: sale.saleType ?? 'standard', via: 'supervisor_publish', lotsCount }, (sale as any).createdBy ?? null);

    return this.findOne(id);
  }

  /** Propagate sale status to all lots that are not in a terminal bid state */
  /**
   * Garde-fou publication : refuse si un lot NON terminal n'a pas de PRIX DE DÉPART > 0.
   * Appelé sur tous les chemins de publication (activate + legal supervisorPublish) pour
   * éviter qu'un lot sans mise à prix ne parte en enchères. Lève avec la liste des lots.
   */
  async assertLotsHaveStartingPrice(saleId: string): Promise<void> {
    const rows = await this.dataSource.query(
      `SELECT id, title FROM mazadtn.lots
        WHERE sale_id = $1 AND deleted_at IS NULL
          AND status NOT IN ('sold','unsold','closed','cancelled','rejected')
          AND (starting_price IS NULL OR starting_price::numeric <= 0)
        ORDER BY created_at ASC`,
      [saleId],
    );
    if (rows.length > 0) {
      const titles = rows
        .map((r: any) => r.title || r.id)
        .slice(0, 10)
        .join(', ');
      throw new BadRequestException({
        error: 'LOT_STARTING_PRICE_REQUIRED',
        message: `Publication impossible : ${rows.length} lot(s) sans prix de départ (> 0) — ${titles}. Renseignez un prix de départ pour chaque lot avant de valider la vente.`,
      });
    }
  }

  private async cascadeStatusToLots(
    saleId: string,
    newStatus: string,
  ): Promise<void> {
    await this.dataSource.query(
      `UPDATE mazadtn.lots
       SET status = $1, updated_at = NOW()
       WHERE sale_id = $2 AND status NOT IN ('sold', 'unsold')`,
      [newStatus, saleId],
    );
  }

  /** Cascade sale dates to all non-terminal lots */
  private async cascadeDatesToLots(
    saleId: string,
    startsAt: Date | null,
    endsAt: Date | null,
  ): Promise<void> {
    await this.dataSource.query(
      `UPDATE mazadtn.lots
       SET starts_at = $1, ends_at = $2, updated_at = NOW()
       WHERE sale_id = $3 AND status NOT IN ('sold', 'unsold')`,
      [startsAt ?? null, endsAt ?? null, saleId],
    );
  }

  async duplicate(id: string): Promise<any> {
    const original = await this.findOneEntity(id);

    const copy = new Sale();
    copy.title = `${original.title} (Copie)`;
    copy.slug =
      slugify(`${original.title}-copie`) +
      '-' +
      Math.random().toString(36).slice(2, 7);
    copy.description = original.description;
    copy.sellerName = original.sellerName;
    // Hériter du RESPONSABLE de la vente d'origine (created_by / created_by_role) :
    // sinon la copie est orpheline (« sans responsable ») — détecté par l'audit R-A7.
    copy.createdBy = original.createdBy ?? null;
    copy.createdByRole = original.createdByRole ?? null;
    copy.status = 'preparation';
    copy.startsAt = null;
    copy.endsAt = null;
    copy.depositAmount = original.depositAmount;
    copy.isFeatured = false;

    const saved = await this.salesRepository.save(copy);

    // Enregistrer dans sale_references pour obtenir un numéro de vente séquentiel
    await this.dataSource.query(
      `INSERT INTO mazadtn.sale_references (sale_id) VALUES ($1) ON CONFLICT DO NOTHING`,
      [saved.id],
    );

    // ── Reprise des lots INVENDUS de la vente d'origine ──────────────────────
    // À la duplication d'une vente (typiquement une vente clôturée), on re-crée
    // ses lots restés « unsold » dans la nouvelle vente, avec :
    //  - un NOUVEAU numéro de lot séquentiel (1, 2, 3…) ;
    //  - une référence Lot-{nouveau numéro de vente}-{séquence} ;
    //  - remise à zéro enchère (prix courant = prix départ, 0 enchère, statut
    //    'preparation', dates nulles) ; les photos sont recopiées.
    // Seuls les 'unsold' sont repris (les 'sold' sont déjà écoulés).
    try {
      const [newRef] = await this.dataSource.query(
        `SELECT sale_number FROM mazadtn.sale_references WHERE sale_id = $1`,
        [saved.id],
      );
      const newSaleNumber = newRef?.sale_number ?? null;

      const unsoldLots = await this.lotsRepository.find({
        where: { saleId: id, status: 'unsold' } as any,
        order: { createdAt: 'ASC' } as any,
      });

      let seq = 0;
      for (const orig of unsoldLots) {
        seq += 1;
        const lotCopy = new Lot();
        lotCopy.title = orig.title;
        lotCopy.slug =
          slugify(orig.title || 'lot') + '-' + Math.random().toString(36).slice(2, 7);
        lotCopy.lotNumber = String(seq);
        lotCopy.reference = newSaleNumber ? `Lot-${newSaleNumber}-${seq}` : null;
        lotCopy.description = orig.description;
        lotCopy.sellerId = orig.sellerId;
        lotCopy.sellerName = orig.sellerName;
        lotCopy.locationCity = orig.locationCity;
        lotCopy.locationGovernorate = orig.locationGovernorate;
        // Nouveau prix de départ = prix du DERNIER enchérisseur (meilleure offre
        // reçue) si le lot avait des enchères — ces invendus ont un prix de
        // réserve non atteint, on repart donc de la dernière offre plutôt que du
        // prix de départ initial. Sinon (aucune enchère), on garde le prix de départ.
        const origStartNum = Number(orig.startingPrice) || 0;
        const lastBidNum = Number(orig.currentPrice) || 0;
        const hadBids = Number(orig.bidCount) > 0;
        const newStartingPrice =
          hadBids && lastBidNum > origStartNum ? orig.currentPrice : orig.startingPrice;
        lotCopy.startingPrice = newStartingPrice;
        lotCopy.currentPrice = newStartingPrice; // remise à zéro sur le nouveau départ
        lotCopy.bidIncrementAmount = orig.bidIncrementAmount;
        lotCopy.reservePrice = orig.reservePrice;
        lotCopy.buyerFeePercent = '0'; // ne jamais recopier un buyer_fee historique
        lotCopy.vatApplicable = orig.vatApplicable;
        lotCopy.autoBiddingEnabled = orig.autoBiddingEnabled;
        lotCopy.autoExtendMinutes = orig.autoExtendMinutes;
        lotCopy.isFeatured = false;
        lotCopy.status = 'preparation';
        lotCopy.condition = orig.condition;
        lotCopy.startsAt = null;
        lotCopy.endsAt = null;
        lotCopy.bidCount = 0;
        lotCopy.viewCount = 0;
        lotCopy.imageUrl = orig.imageUrl;
        lotCopy.categoryId = orig.categoryId;
        lotCopy.saleId = saved.id;

        const savedLot = await this.lotsRepository.save(lotCopy);

        // Recopier les photos du lot (galerie).
        await this.dataSource
          .query(
            `INSERT INTO mazadtn.lot_photos (lot_id, url, position)
             SELECT $1, url, position FROM mazadtn.lot_photos WHERE lot_id = $2`,
            [savedLot.id, orig.id],
          )
          .catch(() => {});
      }
    } catch (e: any) {
      // Non bloquant : la vente est dupliquée même si la reprise des lots échoue.
      // (L'admin pourra ajouter/dupliquer les lots manuellement.)
      // eslint-disable-next-line no-console
      console.error(`[sales.duplicate] reprise lots invendus échouée: ${e?.message}`);
    }

    const [enriched] = await this.enrichWithReference([saved]);
    return enriched;
  }

  /**
   * Assigne un RESPONSABLE (created_by) à une vente — corrige l'anomalie d'audit
   * R-A7 « vente sans responsable ». Endpoint dédié (PATCH bloque created_by).
   */
  async assignResponsible(id: string, userId: string, fallbackRole?: string | null): Promise<any> {
    if (!userId) {
      throw new BadRequestException('Un utilisateur responsable est requis.');
    }
    const sale = await this.findOneEntity(id); // 404 si introuvable
    // Le rôle enregistré = rôle RÉEL de l'utilisateur assigné (superviseur/vendeur/admin),
    // avec repli sur le rôle de l'appelant (cas « m'assigner »).
    let role = fallbackRole ?? null;
    try {
      const [u] = await this.dataSource.query(
        `SELECT role FROM mazadtn.users WHERE id = $1`,
        [userId],
      );
      if (u?.role) role = String(u.role).toLowerCase();
    } catch { /* repli fallbackRole */ }
    sale.createdBy = userId;
    if (role) sale.createdByRole = role;
    const saved = await this.salesRepository.save(sale);
    const [enriched] = await this.enrichWithReference([saved]);
    return enriched;
  }

  /**
   * PHASE 3E (sprint hardening 2026-05-22) : SOFT DELETE.
   *
   * On ne supprime JAMAIS physiquement une vente — on marque deleted_at +
   * deleted_by + deleted_reason. La vente reste en DB pour traçabilité
   * juridique mais devient invisible des listings standards (filtrée
   * dans findAll/findOne via WHERE deleted_at IS NULL).
   *
   * Une version 'deleted' est créée dans sale_versions pour preuve.
   */
  async remove(
    id: string,
    actor?: any,
    reason?: string,
  ): Promise<{ success: boolean; id: string; softDeleted: true }> {
    const sale = await this.findOneEntity(id);

    if (SalesService.LOCKED_STATUSES.includes(sale.status)) {
      throw new BadRequestException(
        `Une vente clôturée/publiée ne peut pas être supprimée. Elle peut uniquement être dupliquée.`,
      );
    }

    if ((sale as any).deletedAt) {
      throw new BadRequestException(
        'Cette vente est déjà supprimée (soft delete).',
      );
    }

    const actorId = actor?.sub || actor?.id || null;
    (sale as any).deletedAt = new Date();
    (sale as any).deletedBy = actorId;
    (sale as any).deletedReason = reason || 'Suppression demandée';
    await this.salesRepository.save(sale);

    // CASCADE (2026-08-04) : soft-delete des LOTS liés. Une vente supprimée doit
    // entraîner la suppression de ses lots (sinon lots orphelins toujours visibles).
    // La vente n'étant supprimable que si NON publiée/clôturée (LOCKED_STATUSES),
    // ses lots ne sont jamais 'sold' → cascade sûre. Best-effort : n'échoue pas
    // la suppression de la vente si l'update lots rencontre un souci.
    let deletedLots = 0;
    try {
      const rows = await this.dataSource.query(
        `UPDATE mazadtn.lots
            SET deleted_at = NOW(), updated_at = NOW()
          WHERE sale_id = $1 AND deleted_at IS NULL
          RETURNING id`,
        [id],
      );
      deletedLots = Array.isArray(rows) ? rows.length : 0;
    } catch {
      /* best-effort : ne pas échouer la suppression de la vente */
    }

    // Trace versionnée du soft delete
    await this.safeCreateSaleVersion({
      sale,
      eventType: 'deleted',
      actor,
      reason: reason || 'Suppression (soft delete)',
      metadata: { hardDelete: false, deletedBy: actorId, cascadedLots: deletedLots },
    });

    return { success: true, id, softDeleted: true, deletedLots } as any;
  }

  /**
   * GET /sales/:id/audit-trail
   * Retourne l'historique complet des actions sur une vente, en agrégeant :
   *   - activity_logs (entity_type='sale' AND entity_id=:id)
   *   - legal_review_history (sale_id=:id)
   *   - cancellation_requests (entity_id=:id AND entity_type='SALE')
   * Trié antéchronologique, max 500 entrées.
   */
  async getAuditTrail(id: string): Promise<any> {
    // 1. activity_logs
    const activityLogs = await this.dataSource
      .query(
        `SELECT
           id,
           'activity' AS source,
           action,
           actor_id        AS "actorId",
           actor_role      AS "actorRole",
           previous_status AS "previousStatus",
           new_status      AS "newStatus",
           category,
           severity,
           ip_address      AS "ipAddress",
           created_at      AS "createdAt"
         FROM mazadtn.activity_logs
         WHERE entity_type = 'sale' AND entity_id = $1
         ORDER BY created_at DESC
         LIMIT 200`,
        [id],
      )
      .catch(() => []);

    // 2. legal_review_history (si présent)
    const legalHistory = await this.dataSource
      .query(
        `SELECT
           id,
           'legal' AS source,
           action,
           actor_id   AS "actorId",
           actor_role AS "actorRole",
           from_status AS "previousStatus",
           to_status   AS "newStatus",
           NULL AS category,
           NULL AS severity,
           NULL AS "ipAddress",
           created_at AS "createdAt",
           notes,
           metadata
         FROM mazadtn.legal_review_history
         WHERE sale_id = $1
         ORDER BY created_at DESC
         LIMIT 200`,
        [id],
      )
      .catch(() => []);

    // 3. cancellation_requests
    const cancellations = await this.dataSource
      .query(
        `SELECT
           id,
           'cancellation' AS source,
           CONCAT('cancellation_', LOWER(status)) AS action,
           requested_by_user_id AS "actorId",
           requested_by_role    AS "actorRole",
           previous_status      AS "previousStatus",
           new_status           AS "newStatus",
           category,
           NULL AS severity,
           NULL AS "ipAddress",
           created_at           AS "createdAt",
           reason               AS notes
         FROM mazadtn.cancellation_requests
         WHERE entity_type = 'SALE' AND entity_id = $1
         ORDER BY created_at DESC
         LIMIT 100`,
        [id],
      )
      .catch(() => []);

    const merged = [...activityLogs, ...legalHistory, ...cancellations].sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );

    return {
      saleId: id,
      count: merged.length,
      entries: merged.slice(0, 500),
    };
  }
}
