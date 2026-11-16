import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { isLotMutationLocked, isSaleContentFrozen } from '../../common/sale-lock';
import {
  FinancialSettlementService,
  resolveCreateTerms,
  validateSaleFinancialTerms,
} from '../financial-settlement/financial-settlement.service';

@Injectable()
export class SellerSpaceService {
  constructor(
    private readonly dataSource: DataSource,
    // F0.1 — capture des termes financiers vendeur (optionnel, gaté
    // FINANCIAL_SETTLEMENT_ENGINE_ENABLED). @Optional() : ne casse pas les tests
    // unitaires qui n'importent pas FinancialSettlementModule.
    @Optional()
    private readonly financialSettlement?: FinancialSettlementService,
  ) {}

  private normalizeText(value: any): string {
    return String(value ?? '').trim();
  }

  private slugify(value: string): string {
    return String(value || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 200);
  }

  /**
   * Convertit une date saisie par l'admin (heure tunisienne, UTC+1)
   * en timestamp UTC pour stockage correct en base.
   * Accepte ISO string sans timezone ("2026-04-28T21:10:00"),
   * avec offset ("2026-04-28T21:10:00+01:00"), ou null/undefined.
   */
  private tunisiaToUtc(value: any): string | null {
    if (!value) return null;
    const raw = String(value).trim();
    if (!raw) return null;
    // Si le client envoie déjà un offset explicite (+XX:XX ou Z), on fait confiance
    if (/[Zz]$/.test(raw) || /[+-]\d{2}:\d{2}$/.test(raw)) {
      const d = new Date(raw);
      return isNaN(d.getTime()) ? null : d.toISOString();
    }
    // Sinon, on considère que la valeur est en heure tunisienne (UTC+1)
    // → on soustrait 60 minutes pour obtenir l'UTC
    const d = new Date(raw);
    if (isNaN(d.getTime())) return null;
    d.setMinutes(d.getMinutes() - 60); // UTC+1 → UTC
    return d.toISOString();
  }

  private toNumberOrNull(value: any): number | null {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  private normalizeCondition(value: string | null | undefined): string {
    const v = String(value || '').trim().toLowerCase();

    if (!v) return 'unknown';
    if (['new', 'excellent', 'good', 'fair', 'poor', 'unknown'].includes(v)) return v;

    if (['neuf'].includes(v)) return 'new';
    if (['excellent', 'tres bon', 'trÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¨s bon'].includes(v)) return 'excellent';
    if (['bon', 'bien', 'good'].includes(v)) return 'good';
    if (['moyen', 'correct', 'fair'].includes(v)) return 'fair';
    if (['mauvais', 'poor'].includes(v)) return 'poor';

    return 'unknown';
  }

  private normalizeSaleStatus(value: string | null | undefined): string {
    const v = String(value || '').trim().toLowerCase();
    if (['preparation', 'pending', 'active', 'closed', 'cancelled'].includes(v)) return v;
    return 'preparation';
  }

  private normalizeLotStatus(value: string | null | undefined): string {
    const v = String(value || '').trim().toLowerCase();
    if (['preparation', 'pending', 'active', 'closed', 'sold', 'unsold', 'disabled'].includes(v)) return v;
    return 'preparation';
  }

  private normalizeSellerSale(row: any) {
    return {
      ...row,
      caution_amount: row?.caution_amount != null ? Number(row.caution_amount) : 50,
      caution_enabled: row?.caution_enabled === true || row?.caution_enabled === 't',
      start_at: row?.start_at || '',
      end_at: row?.end_at || '',
    };
  }

  private normalizeSellerLot(row: any) {
    return {
      id: row?.id,
      sale_id: row?.sale_id || '',
      seller_id: row?.seller_id || '',
      title: row?.title || '',
      description: row?.description || '',
      starting_price: row?.starting_price != null ? Number(row.starting_price) : 0,
      reserve_price: row?.reserve_price != null ? Number(row.reserve_price) : null,
      buy_now_price: null,
      quantity: 1,
      status: row?.status || 'draft',
      item_condition: row?.condition || 'unknown',
      condition: row?.condition || 'unknown',
      category: row?.category_name || '',
      category_name: row?.category_name || '',
      location: row?.location_address || row?.location_city || '',
      location_city: row?.location_city || '',
      location_governorate: row?.location_governorate || '',
      sale_start_at: row?.starts_at || '',
      sale_end_at: row?.ends_at || '',
      image_url: row?.image_url || '',
      main_image_url: row?.image_url || '',
      gallery_image_urls: row?.image_url ? [row.image_url] : [],
      seller_name: row?.seller_name || '',
      created_by: row?.created_by || '',
      created_at: row?.created_at || '',
      updated_at: row?.updated_at || '',
    };
  }

  private async resolveSellerIdByUserId(userId: string): Promise<string> {
    const safeUserId = this.normalizeText(userId);
    if (!safeUserId) {
      throw new NotFoundException('x-user-id manquant');
    }

    const rows = await this.dataSource.query(
      `
      SELECT id
      FROM mazadtn.sellers
      WHERE user_id = $1
      LIMIT 1
      `,
      [safeUserId],
    );

    const sellerId = rows?.[0]?.id;
    if (!sellerId) {
      throw new NotFoundException('Aucun seller.id trouvÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â© pour ce user_id');
    }

    return sellerId;
  }

  private async resolveRealSaleIdFromSellerSaleId(sellerSaleId: string): Promise<string> {
    const safeId = this.normalizeText(sellerSaleId);
    if (!safeId) {
      throw new NotFoundException('sale_id manquant');
    }
    // direct real sales id
    const directSales = await this.dataSource.query(
      `
      SELECT id
      FROM mazadtn.sales
      WHERE id = $1
      LIMIT 1
      `,
      [safeId],
    );

    if (directSales?.[0]?.id) {
      return directSales[0].id;
    }
    // seller sales lookup
    const sellerSalesRows = await this.dataSource.query(
      `
      SELECT id, title, start_at, end_at, location, seller_name
      FROM mazadtn.seller_sales
      WHERE id = $1
      LIMIT 1
      `,
      [safeId],
    );

    const sellerSale = sellerSalesRows?.[0];
    if (!sellerSale) {
      throw new NotFoundException('Vente vendeur introuvable');
    }
    // if linkage exists
    const sellerSalesWithLink = await this.dataSource.query(
      `
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'mazadtn'
        AND table_name = 'seller_sales'
        AND column_name = 'real_sale_id'
      `,
    );

    if ((sellerSalesWithLink?.length || 0) > 0) {
      const linkedRows = await this.dataSource.query(
        `
        SELECT real_sale_id
        FROM mazadtn.seller_sales
        WHERE id = $1
        LIMIT 1
        `,
        [safeId],
      );

      const linkedSaleId = linkedRows?.[0]?.real_sale_id;
      if (linkedSaleId) {
        const realRows = await this.dataSource.query(
          `
          SELECT id
          FROM mazadtn.sales
          WHERE id = $1
          LIMIT 1
          `,
          [linkedSaleId],
        );

        if (realRows?.[0]?.id) {
          return realRows[0].id;
        }
      }
    }
    // fallback by exact title
    const candidateSales = await this.dataSource.query(
      `
      SELECT id
      FROM mazadtn.sales
      WHERE LOWER(COALESCE(title, '')) = LOWER(COALESCE($1, ''))
      ORDER BY created_at DESC
      LIMIT 1
      `,
      [sellerSale.title || ''],
    );

    if (candidateSales?.[0]?.id) {
      return candidateSales[0].id;
    }

    throw new NotFoundException(
      "Aucune vente rÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â©elle trouvÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â©e dans mazadtn.sales pour cette vente vendeur. Il faut crÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â©er/synchroniser la vente rÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â©elle d'abord."
    );
  }

  async getSellerSales(userId: string) {
    const safeUserId = this.normalizeText(userId);
    const rows = await this.dataSource.query(
      `
      SELECT
        ss.id,
        ss.seller_user_id,
        ss.title,
        ss.description,
        ss.start_at,
        ss.end_at,
        ss.location,
        ss.seller_notes,
        ss.supervisor_notes,
        -- Filet de sécurité : si la vente réelle est terminée/annulée mais que
        -- seller_sales est resté 'active' (sync manquée), afficher le vrai statut.
        CASE WHEN ss.status = 'active' AND s.status IN ('closed', 'cancelled')
             THEN s.status ELSE ss.status END AS status,
        ss.seller_name,
        ss.seller_type,
        ss.caution_amount,
        ss.caution_enabled,
        ss.currency,
        ss.real_sale_id,
        ss.created_at,
        ss.updated_at,
        COALESCE(s.sale_type, 'standard') AS sale_type,
        -- Progression paiement/remise (agrégats réels des lots de la vente réelle).
        -- Seuls les lots ADJUGÉS ('sold') se paient/se remettent → dénominateur = lots_sold.
        (SELECT count(*)::int FROM mazadtn.lots l
           WHERE l.sale_id = ss.real_sale_id AND l.deleted_at IS NULL) AS lots_total,
        (SELECT count(*)::int FROM mazadtn.lots l
           WHERE l.sale_id = ss.real_sale_id AND l.deleted_at IS NULL AND l.status = 'sold') AS lots_sold,
        (SELECT count(DISTINCT l.id)::int FROM mazadtn.lots l
           JOIN mazadtn.payments p ON p.lot_id = l.id::text
          WHERE l.sale_id = ss.real_sale_id AND l.deleted_at IS NULL AND p.status = 'paid') AS lots_paid,
        (SELECT count(DISTINCT l.id)::int FROM mazadtn.lots l
           JOIN mazadtn.payments p ON p.lot_id = l.id::text
          WHERE l.sale_id = ss.real_sale_id AND l.deleted_at IS NULL AND p.delivery_status = 'delivered') AS lots_delivered
      FROM mazadtn.seller_sales ss
      LEFT JOIN mazadtn.sales s ON s.id = ss.real_sale_id
      WHERE ss.seller_user_id = $1
      ORDER BY ss.created_at DESC
      `,
      [safeUserId],
    );

    return rows.map((x: any) => this.normalizeSellerSale(x));
  }

    async createSellerSale(payload: any) {
    const sellerType = this.normalizeText(payload?.seller_type);
    if (sellerType.toLowerCase() === 'particulier') {
      throw new BadRequestException('Un vendeur ne peut pas être un particulier.');
    }
    const sellerUserId = this.normalizeText(payload?.seller_user_id);
    if (!sellerUserId) {
      throw new NotFoundException('seller_user_id manquant');
    }

    // F0.1 — résout + valide les termes financiers AVANT toute écriture (rejet précoce).
    // Vente vendeur = VOLONTAIRE : commission plateforme + forfait huissier éventuel.
    const financialTerms = resolveCreateTerms(
      {
        platformCommissionPercent: payload?.platform_commission_percent,
        bailiffCommissionFixedTtc: payload?.bailiff_commission_fixed_ttc,
      },
      'seller',
    );
    validateSaleFinancialTerms(financialTerms);

    const cautionEnabled = payload?.caution_enabled === true || payload?.caution_enabled === 'true';
    // Caution désactivée → aucun montant de caution stocké (sinon un montant fantôme
    // de 50 s'affiche alors que la case est décochée).
    // sales.deposit_amount est NULLABLE → NULL ; seller_sales.caution_amount est NOT NULL → 0.
    const depositAmount = cautionEnabled ? (this.toNumberOrNull(payload?.caution_amount) ?? 50) : null;
    const cautionAmount = cautionEnabled ? (this.toNumberOrNull(payload?.caution_amount) ?? 50) : 0;

    const realSaleRows = await this.dataSource.query(
      `
      INSERT INTO mazadtn.sales (
        id,
        title,
        slug,
        description,
        seller_name,
        status,
        starts_at,
        ends_at,
        deposit_amount,
        caution_enabled,
        is_featured,
        sale_type,
        created_at,
        updated_at
      )
      VALUES (
        gen_random_uuid(),
        $1,
        $2,
        $3,
        $4,
        'preparation',
        $5,
        $6,
        $7,
        $8,
        $9,
        $10,
        NOW(),
        NOW()
      )
      RETURNING id
      `,
      [
        this.normalizeText(payload?.title),
        this.slugify(this.normalizeText(payload?.title) || 'sale') + '-' + Date.now().toString(36),
        this.normalizeText(payload?.description),
        this.normalizeText(payload?.seller_name) || 'SQLFM',
        this.tunisiaToUtc(payload?.start_at),
        this.tunisiaToUtc(payload?.end_at),
        depositAmount,
        cautionEnabled,
        payload?.is_featured === true,
        ['standard', 'flash'].includes(payload?.sale_type) ? payload.sale_type : 'standard',
      ],
    );

    const realSaleId = realSaleRows[0].id;

    // F0.1 — capture des conditions financières sur la vente réelle (gaté ; no-op si OFF).
    // Best-effort : ne doit JAMAIS casser la création de la vente vendeur.
    if (this.financialSettlement) {
      try {
        await this.financialSettlement.captureSaleTerms(
          realSaleId,
          {
            platformCommissionPercent: financialTerms.platformCommissionPercent,
            bailiffCommissionType: financialTerms.bailiffCommissionType,
            bailiffCommissionPercent: financialTerms.bailiffCommissionPercent,
            bailiffCommissionFixedTtc: financialTerms.bailiffCommissionFixedTtc,
          },
          sellerUserId,
        );
      } catch {
        /* non bloquant */
      }
    }

    const rows = await this.dataSource.query(
      `
      INSERT INTO mazadtn.seller_sales (
        id,
        seller_user_id,
        title,
        description,
        start_at,
        end_at,
        location,
        seller_notes,
        supervisor_notes,
        status,
        seller_name,
        seller_type,
        caution_amount,
        caution_enabled,
        currency,
        real_sale_id,
        created_at,
        updated_at
      )
      VALUES (
        gen_random_uuid(),
        $1,
        $2,
        $3,
        $4,
        $5,
        $6,
        $7,
        $8,
        $9,
        $10,
        $11,
        $12,
        $13,
        $14,
        $15,
        NOW(),
        NOW()
      )
      RETURNING *
      `,
      [
        sellerUserId,
        this.normalizeText(payload?.title),
        this.normalizeText(payload?.description),
        this.normalizeText(payload?.start_at) || null,
        this.normalizeText(payload?.end_at) || null,
        this.normalizeText(payload?.location),
        this.normalizeText(payload?.seller_notes),
        '', // supervisor_notes — vide à la création
        'preparation', // statut forcé à la création
        this.normalizeText(payload?.seller_name) || 'SQLFM',
        this.normalizeText(payload?.seller_type) || 'Entreprise privee',
        cautionAmount,
        cautionEnabled,
        this.normalizeText(payload?.currency) || 'TND',
        realSaleId
      ],
    );

    return this.normalizeSellerSale(rows[0]);
  }

  async updateSellerSale(id: string, requesterId: string, payload: any) {
    const sellerType = this.normalizeText(payload?.seller_type);
    if (sellerType && sellerType.toLowerCase() === 'particulier') {
      throw new BadRequestException('Un vendeur ne peut pas être un particulier.');
    }
    const saleId = this.normalizeText(id);

    // Ownership check
    const ownerRows = await this.dataSource.query(
      `SELECT seller_user_id FROM mazadtn.seller_sales WHERE id = $1 LIMIT 1`,
      [saleId],
    );
    if (!ownerRows?.[0]) throw new NotFoundException('Vente vendeur introuvable');
    if (ownerRows[0].seller_user_id !== requesterId) throw new ForbiddenException('Accès refusé');

    // Récupérer l'état actuel
    const currentSaleRows = await this.dataSource.query(
      `SELECT status FROM mazadtn.seller_sales WHERE id = $1 LIMIT 1`,
      [saleId]
    );
    const currentStatus = currentSaleRows?.[0]?.status;

    // Règle : vente déjà soumise/publiée → non modifiable par le vendeur
    if (['active', 'pending'].includes(currentStatus)) {
      throw new BadRequestException(
        currentStatus === 'active'
          ? "Cette vente est publiée et ne peut plus être modifiée. Contactez l'administrateur."
          : 'Cette vente est en attente de validation et ne peut plus être modifiée.'
      );
    }

    // caution_enabled : on ne met à jour que si la valeur est explicitement fournie
    const newCautionEnabled = payload?.caution_enabled !== undefined
      ? (payload.caution_enabled === true || payload.caution_enabled === 'true')
      : undefined;

    const newStartAt = this.normalizeText(payload?.start_at) || null;
    const newEndAt   = this.normalizeText(payload?.end_at)   || null;

    const rows = await this.dataSource.query(
      `
      UPDATE mazadtn.seller_sales
      SET
        title = $2,
        description = $3,
        location = $4,
        seller_notes = $5,
        caution_amount = CASE WHEN COALESCE($8::boolean, caution_enabled) THEN $6 ELSE 0 END,
        caution_enabled = CASE WHEN $8::boolean IS NOT NULL THEN $8 ELSE caution_enabled END,
        currency = $7,
        start_at = COALESCE($9, start_at),
        end_at   = COALESCE($10, end_at),
        updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [
        saleId,
        this.normalizeText(payload?.title),
        this.normalizeText(payload?.description),
        this.normalizeText(payload?.location),
        this.normalizeText(payload?.seller_notes),
        this.toNumberOrNull(payload?.caution_amount) ?? 50,
        this.normalizeText(payload?.currency) || 'TND',
        newCautionEnabled ?? null,
        newStartAt,
        newEndAt,
      ],
    );

    // Synchroniser vers la table sales principale
    if (rows?.[0]?.real_sale_id) {
      const newSaleType = ['standard', 'flash'].includes(payload?.sale_type) ? payload.sale_type : null;
      const newDepositAmount = this.toNumberOrNull(payload?.caution_amount);
      await this.dataSource.query(
        `UPDATE mazadtn.sales
         SET
           caution_enabled = CASE WHEN $2::boolean IS NOT NULL THEN $2 ELSE caution_enabled END,
           starts_at = COALESCE($3, starts_at),
           ends_at   = COALESCE($4, ends_at),
           sale_type = COALESCE($5, sale_type),
           deposit_amount = CASE WHEN COALESCE($2::boolean, caution_enabled) THEN COALESCE($6, deposit_amount) ELSE NULL END,
           updated_at = NOW()
         WHERE id = $1`,
        [rows[0].real_sale_id, newCautionEnabled ?? null, newStartAt, newEndAt, newSaleType, newDepositAmount],
      ).catch(() => {});
    }

    if (!rows?.[0]) {
      throw new NotFoundException('Vente vendeur introuvable');
    }

    return this.normalizeSellerSale(rows[0]);
  }

  /** Vendeur soumet sa vente pour validation par le superviseur */
  async submitSaleForReview(id: string, userId: string): Promise<any> {
    const saleId = this.normalizeText(id);
    const safeUserId = this.normalizeText(userId);

    const rows = await this.dataSource.query(
      `SELECT id, status, real_sale_id FROM mazadtn.seller_sales
       WHERE id = $1 AND seller_user_id = $2 LIMIT 1`,
      [saleId, safeUserId],
    );
    if (!rows?.[0]) throw new NotFoundException('Vente introuvable');

    const { status, real_sale_id: realSaleId } = rows[0];
    if (status !== 'preparation') {
      throw new BadRequestException(
        'Seules les ventes en préparation peuvent être soumises pour validation.'
      );
    }

    // Vérifier qu'il y a au moins un lot
    if (realSaleId) {
      const lotCount = await this.dataSource.query(
        `SELECT COUNT(*)::int AS cnt FROM mazadtn.lots WHERE sale_id = $1`,
        [realSaleId],
      );
      if (Number(lotCount[0]?.cnt ?? 0) === 0) {
        throw new BadRequestException(
          'Impossible de soumettre : la vente ne contient aucun lot.'
        );
      }
    }

    // Passer en attente dans seller_sales
    await this.dataSource.query(
      `UPDATE mazadtn.seller_sales SET status = 'pending', updated_at = NOW() WHERE id = $1`,
      [saleId],
    );

    // Propager dans la table principale + lots
    if (realSaleId) {
      await this.dataSource.query(
        `UPDATE mazadtn.sales SET status = 'pending', updated_at = NOW() WHERE id = $1`,
        [realSaleId],
      );
      await this.dataSource.query(
        `UPDATE mazadtn.lots SET status = 'pending', updated_at = NOW()
         WHERE sale_id = $1 AND status NOT IN ('sold', 'unsold')`,
        [realSaleId],
      );

      // Entrer dans la file de révision juridique : créer une legal_review 'pending'
      // si aucune révision active n'existe. Sans ça, la vente soumise est INVISIBLE
      // dans l'admin (« Supervision » / « Validation Huissier » lisent legal_reviews,
      // pas sales.status) → aucune assignation d'huissier possible. Idempotent.
      await this.dataSource.query(
        `INSERT INTO mazadtn.legal_reviews (sale_id, status)
         SELECT $1, 'pending'
          WHERE NOT EXISTS (
            SELECT 1 FROM mazadtn.legal_reviews r
             WHERE r.sale_id = $1 AND r.status NOT IN ('published', 'rejected')
          )`,
        [realSaleId],
      );
    }

    return { success: true, status: 'pending' };
  }

  async deleteSellerSale(id: string, requesterId: string) {
    const saleId = this.normalizeText(id);

    // Ownership check — seller can only delete their own sales
    const ownerRows = await this.dataSource.query(
      `SELECT seller_user_id FROM mazadtn.seller_sales WHERE id = $1 LIMIT 1`,
      [saleId],
    );
    if (!ownerRows?.[0]) {
      throw new NotFoundException('Vente vendeur introuvable');
    }
    if (ownerRows[0].seller_user_id !== requesterId) {
      throw new ForbiddenException('Accès refusé');
    }

    const rows = await this.dataSource.query(
      `DELETE FROM mazadtn.seller_sales WHERE id = $1 RETURNING id`,
      [saleId],
    );

    if (!rows?.[0]) {
      throw new NotFoundException('Vente vendeur introuvable');
    }

    return { success: true, id: saleId };
  }

  async getSellerLots(userId: string) {
    const sellerId = await this.resolveSellerIdByUserId(userId);

    // Fetch lots belonging to this seller (created via admin or seller-space form)
    const rows = await this.dataSource.query(
      `
      SELECT
        l.id,
        l.sale_id,
        l.seller_id,
        l.title,
        l.description,
        l.starting_price,
        l.reserve_price,
        l.status,
        l.condition,
        l.location_city,
        l.location_governorate,
        l.starts_at,
        l.ends_at,
        COALESCE(NULLIF(l.image_url, ''), (
          SELECT lp.url FROM mazadtn.lot_photos lp
           WHERE lp.lot_id = l.id
           ORDER BY lp.position ASC NULLS LAST, lp.created_at ASC
           LIMIT 1
        )) AS image_url,
        l.created_at,
        l.updated_at,
        l.seller_name,
        c.name_fr AS category_name,
        -- Map admin sale_id back to seller_sales.id when a matching seller_sale exists
        -- Try by real_sale_id first, then by matching title (when real_sale_id not set yet)
        COALESCE(
          (SELECT ss.id FROM mazadtn.seller_sales ss
           WHERE ss.seller_user_id = $2
             AND (ss.real_sale_id = l.sale_id
                  OR (ss.real_sale_id IS NULL
                      AND LOWER(TRIM(ss.title)) = LOWER(TRIM(
                        (SELECT s.title FROM mazadtn.sales s WHERE s.id = l.sale_id LIMIT 1)
                      ))
                     )
                 )
           LIMIT 1),
          l.sale_id
        ) AS display_sale_id
      FROM mazadtn.lots l
      LEFT JOIN mazadtn.categories c ON c.id = l.category_id
      WHERE l.seller_id = $1
      ORDER BY l.created_at DESC
      `,
      [sellerId, userId],
    );

    // Auto-link real_sale_id in seller_sales where missing (fire-and-forget)
    for (const row of rows) {
      if (row.display_sale_id && row.display_sale_id !== row.sale_id) {
        this.dataSource.query(
          `UPDATE mazadtn.seller_sales SET real_sale_id = $1
           WHERE id = $2 AND real_sale_id IS NULL`,
          [row.sale_id, row.display_sale_id],
        ).catch(() => {});
      }
    }

    return rows.map((x: any) => ({
      ...this.normalizeSellerLot(x),
      // Use display_sale_id so the frontend filter matches seller_sales.id
      sale_id: x.display_sale_id || x.sale_id,
    }));
  }

  /**
   * Paiements des lots du vendeur (module Finances — Paiements reçus / en attente).
   * LECTURE SEULE depuis la table `payments` : montants STOCKÉS, AUCUN recalcul de commission/
   * TVA/net (cohérent avec le moteur de règlement). Un vendeur ne voit QUE les paiements de SES
   * lots (jointure lots.seller_id = son sellerId). L'email acheteur n'est PAS exposé (RGPD).
   */
  async getSellerPayments(userId: string) {
    const sellerId = await this.resolveSellerIdByUserId(userId);
    const rows = await this.dataSource.query(
      `
      SELECT
        p.id, p.lot_id, p.lot_number, p.lot_title, p.winner_name,
        p.adjudication_price, p.commission_percent, p.commission_amount,
        p.vat_amount, p.total_amount, p.status, p.payment_method,
        p.paid_at, p.payment_deadline, p.invoice_number, p.relance_count, p.created_at,
        p.delivery_status, p.delivered_at
      FROM mazadtn.payments p
      JOIN mazadtn.lots l ON l.id::text = p.lot_id
      WHERE l.seller_id = $1
        AND p.status <> 'cancelled'
      ORDER BY p.created_at DESC
      `,
      [sellerId],
    );
    // NB : les paiements ANNULÉS (status='cancelled') sont exclus — ils ne représentent
    // ni une recette, ni une commission due (ex. lot annulé/re-listé). Les inclure gonflait
    // faussement les totaux (commissions d'annulés comptées alors que l'adjudication ne l'était pas).
    const num = (v: any) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    };
    const round3 = (n: number) => Math.round(n * 1000) / 1000;
    const isPaid = (r: any) => r.status === 'paid';
    const isPending = (r: any) => r.status === 'pending' || r.status === 'overdue';
    const sumAdj = (pred: (r: any) => boolean) =>
      round3(
        rows
          .filter(pred)
          .reduce((a: number, r: any) => a + num(r.adjudication_price), 0),
      );
    const paidAdjudication = sumAdj(isPaid);
    const pendingAdjudication = sumAdj(isPending);

    // Net vendeur (à recevoir) = adjugé − commissions − TVA − huissier, source unique
    // financial_settlements LOCKED (aucun recalcul). Alimente la tuile « Net à recevoir »
    // du dashboard, cohérent avec « Relevés & commissions ». Best-effort (0 si vide).
    const netRows = await this.dataSource
      .query(
        `SELECT COALESCE(SUM(fs.seller_net_amount), 0)::float AS net
           FROM mazadtn.financial_settlements fs
           JOIN mazadtn.lots l ON l.id = fs.lot_id
          WHERE l.seller_id = $1 AND fs.status = 'LOCKED'`,
        [sellerId],
      )
      .catch(() => []);
    const sellerNetTotal = round3(num(netRows?.[0]?.net));

    return {
      payments: rows,
      totals: {
        count: rows.length,
        paidCount: rows.filter(isPaid).length,
        pendingCount: rows.filter(isPending).length,
        paidAdjudication,
        pendingAdjudication,
        // Chiffre d'affaires réalisé = adjudications encaissées + en attente (hors annulés).
        realizedAdjudication: round3(paidAdjudication + pendingAdjudication),
        // Commissions dues (hors annulés — la requête exclut déjà cancelled).
        commissionsTotal: round3(
          rows.reduce((a: number, r: any) => a + num(r.commission_amount), 0),
        ),
        // Net à recevoir (net vendeur total, issu des règlements financiers).
        sellerNetTotal,
      },
    };
  }

  /**
   * Le vendeur vérifie le code de retrait présenté par l'acheteur et confirme la remise du lot.
   * Contrôle de propriété (le lot doit appartenir au vendeur), paiement doit être 'paid'.
   * Passe delivery_status → 'delivered'. Idempotent (déjà remis → success). Le code n'est
   * JAMAIS renvoyé au vendeur : il est seulement comparé.
   */
  async verifyPickupBySeller(userId: string, paymentId: string, code: string) {
    const sellerId = await this.resolveSellerIdByUserId(userId);
    const rows = await this.dataSource.query(
      `
      SELECT p.id, p.status, p.pickup_code, p.delivery_status
      FROM mazadtn.payments p
      JOIN mazadtn.lots l ON l.id::text = p.lot_id
      WHERE p.id = $1 AND l.seller_id = $2
      LIMIT 1
      `,
      [paymentId, sellerId],
    );
    const p = rows[0];
    if (!p) {
      throw new NotFoundException('Paiement introuvable ou non autorisé.');
    }
    if (p.status !== 'paid') {
      return { success: false, deliveryStatus: p.delivery_status ?? null, message: "Le lot n'est pas encore payé — remise impossible." };
    }
    if (p.delivery_status === 'delivered') {
      return { success: true, deliveryStatus: 'delivered', message: 'Ce lot a déjà été remis.' };
    }
    if (!p.pickup_code) {
      return { success: false, deliveryStatus: p.delivery_status ?? null, message: 'Aucun code de retrait généré pour ce paiement.' };
    }
    const submitted = String(code || '').trim().toUpperCase();
    if (!submitted || submitted !== String(p.pickup_code).trim().toUpperCase()) {
      return { success: false, deliveryStatus: p.delivery_status ?? 'awaiting_pickup', message: 'Code incorrect. Vérifiez le code communiqué par l’acheteur.' };
    }
    await this.dataSource.query(
      `UPDATE mazadtn.payments SET delivery_status='delivered', delivered_at=NOW(), delivered_by=$2 WHERE id=$1`,
      [paymentId, sellerId],
    );
    return { success: true, deliveryStatus: 'delivered', message: 'Remise confirmée avec succès.' };
  }

  async getSellerLotsBySaleId(userId: string, saleId: string) {
    const sellerId = await this.resolveSellerIdByUserId(userId);
    const realSaleId = await this.resolveRealSaleIdFromSellerSaleId(saleId);

    const rows = await this.dataSource.query(
      `
      SELECT
        l.id,
        l.sale_id,
        l.seller_id,
        l.title,
        l.description,
        l.starting_price,
        l.reserve_price,
        l.status,
        l.condition,
        l.location_city,
        l.location_governorate,
        l.starts_at,
        l.ends_at,
        COALESCE(NULLIF(l.image_url, ''), (
          SELECT lp.url FROM mazadtn.lot_photos lp
           WHERE lp.lot_id = l.id
           ORDER BY lp.position ASC NULLS LAST, lp.created_at ASC
           LIMIT 1
        )) AS image_url,
        l.created_at,
        l.updated_at,
        l.seller_name,
        c.name_fr AS category_name
      FROM mazadtn.lots l
      LEFT JOIN mazadtn.categories c ON c.id = l.category_id
      WHERE l.sale_id = $1 AND l.seller_id = $2
      ORDER BY l.created_at DESC
      `,
      [realSaleId, sellerId],
    );

    // Override sale_id with the original seller-space sale ID so the frontend
    // filter (filteredLots = lots.filter(x => x.sale_id === selectedSaleId))
    // works correctly regardless of whether the lot was created via the admin
    // endpoint (mazadtn.sales ID) or the seller-space endpoint.
    return rows.map((x: any) => ({
      ...this.normalizeSellerLot(x),
      sale_id: saleId,
    }));
  }

  /**
   * VERROU VENTE→LOTS (règle métier 2026-07-17) — source unique : src/common/sale-lock.ts.
   * Refuse toute mutation de lot dès que la vente parente est en révision juridique (contenu
   * gelé, seules les dates de la VENTE restent modifiables par le superviseur) ou publiée.
   */
  private assertSaleMutableForLots(saleStatus: any, action: string): void {
    if (!isLotMutationLocked(saleStatus)) return;
    throw new BadRequestException(
      isSaleContentFrozen(saleStatus)
        ? `Impossible de ${action} ce lot : la vente est en révision juridique — son contenu et ses lots sont verrouillés.`
        : `Impossible de ${action} ce lot : la vente (statut '${String(saleStatus)}') est publiée ou clôturée — son contenu est verrouillé.`,
    );
  }

  /** Charge la vente parente d'un lot et applique le verrou. */
  private async assertParentSaleMutableByLot(lotId: string, action: string): Promise<void> {
    const rows = await this.dataSource
      .query(
        `SELECT s.status AS status
           FROM mazadtn.lots l
           JOIN mazadtn.sales s ON s.id = l.sale_id
          WHERE l.id = $1
          LIMIT 1`,
        [lotId],
      )
      .catch(() => []);
    this.assertSaleMutableForLots(rows?.[0]?.status, action);
  }

  async createLot(userId: string, payload: any) {
    const sellerId = await this.resolveSellerIdByUserId(userId);

    // ── RÈGLE DE SÉCURITÉ : un vendeur ne peut créer des lots que dans SES PROPRES ventes ──
    // On vérifie que le sale_id soumis appartient à ce vendeur (via seller_sales)
    const saleIdToCheck = this.normalizeText(payload?.sale_id);
    if (!saleIdToCheck) {
      throw new BadRequestException('sale_id est obligatoire');
    }
    const ownerCheck = await this.dataSource.query(
      `SELECT id FROM mazadtn.seller_sales
       WHERE (id = $1 OR real_sale_id = $1) AND seller_user_id = $2
       LIMIT 1`,
      [saleIdToCheck, userId],
    );
    if (!ownerCheck?.length) {
      throw new ForbiddenException(
        'Vous ne pouvez créer des lots que dans vos propres ventes.',
      );
    }
    // ────────────────────────────────────────────────────────────────────────

    const realSaleId = await this.resolveRealSaleIdFlexible(saleIdToCheck);

    const saleRows = await this.dataSource.query(
      `
      SELECT id, status, starts_at, ends_at
      FROM mazadtn.sales
      WHERE id = $1
      LIMIT 1
      `,
      [realSaleId],
    );

    // Verrou vente→lots (règle métier 2026-07-17) : aucun ajout de lot si la vente parente est
    // en révision juridique (contenu gelé) ou publiée/clôturée. Null-safe : si la vente est
    // introuvable, la garde est inerte et le NotFound ci-dessous prend le relais.
    this.assertSaleMutableForLots(saleRows?.[0]?.status, 'ajouter');

    if (!saleRows?.[0]?.id) {
      throw new NotFoundException('Vente rÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â©elle introuvable');
    }

    let categoryId: string | null = null;
    const categoryText = this.normalizeText(payload?.category);
    if (categoryText) {
      const catRows = await this.dataSource.query(
        `
        SELECT id
        FROM mazadtn.categories
        WHERE LOWER(COALESCE(name_fr, '')) = LOWER($1)
           OR LOWER(COALESCE(name_en, '')) = LOWER($1)
           OR LOWER(COALESCE(name_ar, '')) = LOWER($1)
        ORDER BY created_at ASC
        LIMIT 1
        `,
        [categoryText],
      );
      categoryId = catRows?.[0]?.id || null;
    }

    const title = this.normalizeText(payload?.title);
    if (!title) {
      throw new BadRequestException('Le titre du lot est obligatoire.');
    }
    const description = this.normalizeText(payload?.description);

    let startingPrice = this.toNumberOrNull(payload?.starting_price);
    if (startingPrice == null || startingPrice < 1) {
      startingPrice = 1;
    }

    const reservePrice = this.toNumberOrNull(payload?.reserve_price);
    if (reservePrice != null && reservePrice < startingPrice) {
      throw new BadRequestException('Le prix de rÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â©serve doit ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Âªtre supÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â©rieur ou ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â©gal au prix de dÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â©part.');
    }

    const bidIncrement = this.toNumberOrNull(payload?.bid_increment_amount) ?? 100;

    const city = this.normalizeText(payload?.location_city || payload?.city);
    const governorate = this.normalizeText(payload?.location_governorate || payload?.governorate);
    const address = this.normalizeText(payload?.location || payload?.location_address);

    const lotNumber = this.normalizeText(payload?.reference) || ("LOT-" + Date.now());
    const slug = this.slugify(title || lotNumber) + '-' + Date.now().toString(36);
    // Héritage depuis la vente parente : statut et dates
    const parentSale = saleRows[0];
    const status = parentSale.status || 'preparation';
    const condition = this.normalizeCondition(payload?.item_condition || payload?.condition);
    const startsAt = parentSale.starts_at || null;
    const endsAt = parentSale.ends_at || null;
    const imageUrl = this.normalizeText(payload?.main_image_url || payload?.image_url) || null;
    const sellerName = this.normalizeText(payload?.seller_name) || 'SQLFM';

    const rows = await this.dataSource.query(
      `
      INSERT INTO mazadtn.lots (
        id,
        sale_id,
        seller_id,
        category_id,
        lot_number,
        title,
        slug,
        description,
        location_city,
        location_governorate,
        reserve_price,
        starting_price,
        current_price,
        bid_increment_amount,
        buyer_fee_percent,
        status,
        condition,
        starts_at,
        ends_at,
        created_at,
        updated_at,
        image_url,
        seller_name,
        vat_applicable,
        auto_bidding_enabled,
        auto_extend_minutes,
        is_featured
      )
      VALUES (
        gen_random_uuid(),
        $1,
        $2,
        $3,
        $4,
        $5,
        $6,
        $7,
        NULLIF($8, ''),
        NULLIF($9, ''),
        $10,
        $11,
        $11,
        $12,
        5,
        $13,
        $14,
        $15,
        $16,
        NOW(),
        NOW(),
        $17,
        $18,
        false,
        false,
        2,
        false
      )
      RETURNING *
      `,
      [
        realSaleId,
        sellerId,
        categoryId,
        lotNumber,
        title,
        slug,
        description,
        city,
        governorate,
        reservePrice,
        startingPrice,
        bidIncrement,
        status,
        condition,
        startsAt,
        endsAt,
        imageUrl,
        sellerName,
      ],
    );

    return this.normalizeSellerLot(rows[0]);
  }

  async updateLot(id: string, userId: string, payload: any) {
    const sellerId = await this.resolveSellerIdByUserId(userId);
    const lotId = this.normalizeText(id);

    // Verrou vente→lots : la vente parente prime (révision juridique / publiée).
    await this.assertParentSaleMutableByLot(lotId, 'modifier');

    // Rule: sold lot cannot be re-activated
    const currentLotRows = await this.dataSource.query(
      `SELECT status FROM mazadtn.lots WHERE id = $1 LIMIT 1`,
      [lotId]
    );
    if (currentLotRows?.[0]?.status === 'sold') {
      throw new BadRequestException('Ce lot a été vendu et ne peut plus être réactivé.');
    }

    // Rule: lot can only be activated if the sale is active
    const newStatus = this.normalizeLotStatus(payload?.status);
    if (newStatus === 'active') {
      const saleCheck = await this.dataSource.query(
        `SELECT status FROM mazadtn.sales WHERE id = (SELECT sale_id FROM mazadtn.lots WHERE id = $1 LIMIT 1) LIMIT 1`,
        [lotId]
      );
      if (saleCheck?.[0]?.status !== 'active') {
        throw new BadRequestException('Impossible d\'activer ce lot : la vente associée n\'est pas encore active.');
      }
    }

    let categoryId: string | null = null;
    const categoryText = this.normalizeText(payload?.category);
    if (categoryText) {
      const catRows = await this.dataSource.query(
        `
        SELECT id
        FROM mazadtn.categories
        WHERE LOWER(COALESCE(name_fr, '')) = LOWER($1)
           OR LOWER(COALESCE(name_en, '')) = LOWER($1)
           OR LOWER(COALESCE(name_ar, '')) = LOWER($1)
        ORDER BY created_at ASC
        LIMIT 1
        `,
        [categoryText],
      );
      categoryId = catRows?.[0]?.id || null;
    }

    const rows = await this.dataSource.query(
      `
      UPDATE mazadtn.lots
      SET
        category_id = $3,
        title = $4,
        slug = $5,
        description = $6,
        location_city = NULLIF($7, ''),
        location_governorate = NULLIF($8, ''),
        reserve_price = $9,
        starting_price = $10,
        current_price = $10,
        bid_increment_amount = $11,
        status = $12,
        condition = $13,
        starts_at = $14,
        ends_at = $15,
        image_url = $16,
        seller_name = $17,
        updated_at = NOW()
      WHERE id = $1
        AND seller_id = $2
      RETURNING *
      `,
      [
        lotId,
        sellerId,
        categoryId,
        this.normalizeText(payload?.title),
        this.slugify(this.normalizeText(payload?.title)) + '-' + Date.now().toString(36),
        this.normalizeText(payload?.description),
        this.normalizeText(payload?.location_city || payload?.city),
        this.normalizeText(payload?.location_governorate || payload?.governorate),
        (() => {
          const nextStartingPrice = this.toNumberOrNull(payload?.starting_price);
          const normalizedStartingPrice = nextStartingPrice == null || nextStartingPrice < 1 ? 1 : nextStartingPrice;
          const nextReservePrice = this.toNumberOrNull(payload?.reserve_price);
          if (nextReservePrice != null && nextReservePrice < normalizedStartingPrice) {
            throw new BadRequestException('Le prix de rÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â©serve doit ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Âªtre supÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â©rieur ou ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â©gal au prix de dÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â©part.');
          }
          return nextReservePrice;
        })(),
        (() => {
          const nextStartingPrice = this.toNumberOrNull(payload?.starting_price);
          return nextStartingPrice == null || nextStartingPrice < 1 ? 1 : nextStartingPrice;
        })(),
        this.toNumberOrNull(payload?.bid_increment_amount) ?? 100,
        this.normalizeLotStatus(payload?.status),
        this.normalizeCondition(payload?.item_condition || payload?.condition),
        this.tunisiaToUtc(payload?.sale_start_at),
        this.tunisiaToUtc(payload?.sale_end_at),
        this.normalizeText(payload?.main_image_url || payload?.image_url) || null,
        this.normalizeText(payload?.seller_name) || 'SQLFM',
      ],
    );

    if (!rows?.[0]) {
      throw new NotFoundException('Lot introuvable');
    }

    return this.normalizeSellerLot(rows[0]);
  }

  async disableLot(id: string, userId: string) {
    const sellerId = await this.resolveSellerIdByUserId(userId);
    const lotId = this.normalizeText(id);

    const rows = await this.dataSource.query(
      `
      UPDATE mazadtn.lots
      SET
        status = 'disabled',
        updated_at = NOW()
      WHERE id = $1
        AND seller_id = $2
      RETURNING *
      `,
      [lotId, sellerId],
    );

    if (!rows?.[0]) {
      throw new NotFoundException('Lot introuvable');
    }

    return this.normalizeSellerLot(rows[0]);
  }

  async deleteLot(id: string, userId: string) {
    const sellerId = await this.resolveSellerIdByUserId(userId);
    const lotId = this.normalizeText(id);

    // Verrou vente→lots : suppression interdite si la vente est en révision ou publiée.
    await this.assertParentSaleMutableByLot(lotId, 'supprimer');

    const rows = await this.dataSource.query(
      `
      DELETE FROM mazadtn.lots
      WHERE id = $1
        AND seller_id = $2
      RETURNING id
      `,
      [lotId, sellerId],
    );

    if (!rows?.[0]) {
      throw new NotFoundException('Lot introuvable');
    }

    return { success: true, id: lotId };
  }
private async resolveRealSaleIdFlexible(inputId: string): Promise<string> {
  const id = this.normalizeText(inputId);

  // 1. direct sale
  const direct = await this.dataSource.query(
    'SELECT id FROM mazadtn.sales WHERE id = $1 LIMIT 1',
    [id]
  );

  if (direct?.[0]?.id) return direct[0].id;

  // 2. seller sale
  const seller = await this.dataSource.query(
    'SELECT * FROM mazadtn.seller_sales WHERE id = $1 LIMIT 1',
    [id]
  );

  if (!seller?.[0]) {
    throw new NotFoundException('Vente introuvable');
  }

  // 3. already linked
  if (seller[0].real_sale_id) {
    return seller[0].real_sale_id;
  }

  // 4. create sale
  const created = await this.dataSource.query(
    `INSERT INTO mazadtn.sales 
     (id, title, slug, description, seller_name, status, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, 'draft', NOW(), NOW())
     RETURNING id`,
    [
      seller[0].title,
      this.slugify(seller[0].title) + '-' + Date.now().toString(36),
      seller[0].description,
      seller[0].seller_name || 'SQLFM'
    ]
  );

  const newId = created[0].id;

  // 5. link
  await this.dataSource.query(
    'UPDATE mazadtn.seller_sales SET real_sale_id = $2 WHERE id = $1',
    [id, newId]
  );

  return newId;
}

  // ══ ESPACE VENDEUR — Modèles de lot ════════════════════════════════════════
  async getLotTemplates(userId: string) {
    const sellerId = await this.resolveSellerIdByUserId(userId);
    const rows = await this.dataSource.query(
      `SELECT id, name, payload, created_at, updated_at
         FROM mazadtn.seller_lot_templates WHERE seller_id = $1 ORDER BY updated_at DESC`,
      [sellerId],
    );
    return rows || [];
  }

  async createLotTemplate(userId: string, dto: { name?: string; payload?: any }) {
    const sellerId = await this.resolveSellerIdByUserId(userId);
    const name = this.normalizeText(dto?.name);
    if (!name) throw new BadRequestException('Nom du modèle requis.');
    const payload = dto?.payload && typeof dto.payload === 'object' ? dto.payload : {};
    const rows = await this.dataSource.query(
      `INSERT INTO mazadtn.seller_lot_templates (seller_id, name, payload)
       VALUES ($1, $2, $3::jsonb) RETURNING id, name, payload, created_at, updated_at`,
      [sellerId, name, JSON.stringify(payload)],
    );
    return rows?.[0];
  }

  async deleteLotTemplate(userId: string, id: string) {
    const sellerId = await this.resolveSellerIdByUserId(userId);
    const res = await this.dataSource.query(
      `DELETE FROM mazadtn.seller_lot_templates WHERE id = $1 AND seller_id = $2 RETURNING id`,
      [id, sellerId],
    );
    if (!res?.length) throw new NotFoundException('Modèle introuvable.');
    return { success: true };
  }

  // ══ ESPACE VENDEUR — Sécurité / compte ═════════════════════════════════════
  async getAccountInfo(userId: string) {
    const rows = await this.dataSource.query(
      `SELECT email, role, status, last_login_at, is_email_verified
         FROM mazadtn.users WHERE id = $1 LIMIT 1`,
      [userId],
    );
    const u = rows?.[0];
    if (!u) throw new NotFoundException('Compte introuvable.');
    return {
      email: u.email,
      role: u.role,
      status: u.status,
      lastLoginAt: u.last_login_at,
      emailVerified: !!u.is_email_verified,
    };
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    const cur = String(currentPassword || '');
    const next = String(newPassword || '');
    if (next.length < 8) {
      throw new BadRequestException('Le nouveau mot de passe doit contenir au moins 8 caractères.');
    }
    const rows = await this.dataSource.query(
      `SELECT password_hash FROM mazadtn.users WHERE id = $1 LIMIT 1`,
      [userId],
    );
    const hash = rows?.[0]?.password_hash;
    if (!hash) throw new NotFoundException('Compte introuvable.');
    const ok = await bcrypt.compare(cur, hash);
    if (!ok) throw new BadRequestException('Mot de passe actuel incorrect.');
    const newHash = await bcrypt.hash(next, 12);
    await this.dataSource.query(
      `UPDATE mazadtn.users SET password_hash = $2 WHERE id = $1`,
      [userId, newHash],
    );
    return { success: true };
  }
}