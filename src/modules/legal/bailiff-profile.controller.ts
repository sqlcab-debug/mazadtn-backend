import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';

/**
 * Endpoints "me" pour le huissier connecté.
 *
 *  GET /bailiff/me/profile  → profil utilisateur + cabinet (BailiffOffice) +
 *                              compteurs (interventions en cours, totales)
 *  GET /bailiff/me/interventions → historique chronologique des actions
 *                              du huissier (assignations, resubmits, annulations)
 *
 * Le RolesGuard est configuré pour accepter bailiff/huissier/auctioneer
 * (cf RolesGuard 5b — alias).
 */
@Controller('bailiff/me')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.BAILIFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class BailiffProfileController {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  @Get('profile')
  async getProfile(@Req() req: any) {
    const u = req?.user || {};
    const bailiffUserId: string | null = u.id || u.sub || null;
    if (!bailiffUserId) {
      return { error: 'no_user' };
    }

    // Profil utilisateur (note : la table users a first_name + last_name, pas full_name)
    const userRows = await this.dataSource.query(
      `SELECT id, email,
              first_name,
              last_name,
              TRIM(CONCAT(COALESCE(first_name, ''), ' ', COALESCE(last_name, ''))) AS full_name,
              role,
              bailiff_office_id,
              created_at
       FROM mazadtn.users
       WHERE id = $1
       LIMIT 1`,
      [bailiffUserId],
    );
    const user = userRows?.[0] || null;

    // Cabinet (BailiffOffice) si associé
    let office: any = null;
    if (user?.bailiff_office_id) {
      const officeRows = await this.dataSource
        .query(
          `SELECT id, name, lawyer_card_number, address, city, governorate,
                  phone, email, status, created_at
           FROM mazadtn.bailiff_offices
           WHERE id = $1
           LIMIT 1`,
          [user.bailiff_office_id],
        )
        .catch(() => []);
      office = officeRows?.[0] || null;
    }

    // Compteurs interventions
    const counters = await this.dataSource
      .query(
        `SELECT
           COUNT(*) FILTER (WHERE status IN ('assigned','in_review'))      AS in_progress,
           COUNT(*) FILTER (WHERE status = 'resubmitted')                  AS resubmitted,
           COUNT(*) FILTER (WHERE status = 'published')                    AS published,
           COUNT(*) FILTER (WHERE status = 'rejected')                     AS rejected,
           COUNT(*)                                                         AS total
         FROM mazadtn.legal_reviews
         WHERE bailiff_id = $1`,
        [bailiffUserId],
      )
      .catch(() => [{}]);

    // Demandes d'annulation où le huissier est intervenu
    const cancelStats = await this.dataSource
      .query(
        `SELECT
           COUNT(*) FILTER (WHERE bailiff_decision = 'APPROVED') AS approved,
           COUNT(*) FILTER (WHERE bailiff_decision = 'REJECTED') AS rejected,
           COUNT(*) FILTER (WHERE bailiff_decision IS NULL AND status = 'BAILIFF_PENDING') AS pending
         FROM mazadtn.cancellation_requests
         WHERE bailiff_decision_by = $1
            OR status = 'BAILIFF_PENDING'`,
        [bailiffUserId],
      )
      .catch(() => [{}]);

    /**
     * P10-FIX (2026-05-25) : GMV réel et lots vendus pour les ventes validées
     * par cet huissier. Faille I03 (audit 2026-05-25) : les métriques financières
     * n'existaient pas, ce qui bloquait la responsabilité fiduciaire.
     *
     * GMV = somme des current_price des lots status='sold' dans des ventes
     * publiées par cet huissier (legal_reviews.status='published' + bailiff_id).
     * Précision : TYPE NUMERIC côté DB → COALESCE+CAST pour retourner 0.000 si nul.
     */
    const gmvStats = await this.dataSource
      .query(
        `SELECT
           COUNT(l.id) FILTER (WHERE l.status = 'sold')                          AS sold_lots_count,
           COUNT(DISTINCT lr.sale_id)                                             AS validated_sales_count,
           COALESCE(
             SUM(l.current_price::numeric) FILTER (WHERE l.status = 'sold'),
             0
           )                                                                       AS gmv_total
         FROM mazadtn.legal_reviews lr
         JOIN mazadtn.lots l ON l.sale_id = lr.sale_id AND l.deleted_at IS NULL
         WHERE lr.bailiff_id = $1
           AND lr.status = 'published'`,
        [bailiffUserId],
      )
      .catch(() => [{}]);

    // Rémunération huissier (Sprint forfait/commission) — LECTURE SEULE.
    // Commission (%) applicable aux ventes créées par l'huissier (Flow B).
    // Le forfait des ventes créées par un vendeur (Flow A) est négocié hors ligne.
    // Valeur "à définir" tant qu'aucune règle active PERCENTAGE n'est configurée (admin).
    const feeRuleRows = await this.dataSource
      .query(
        `SELECT percentage_rate, pricing_mode
           FROM mazadtn.bailiff_fee_rules
          WHERE bailiff_id = $1 AND is_active = true AND deleted_at IS NULL
            AND pricing_mode IN ('PERCENTAGE','FIXED_PLUS_PERCENTAGE')
          ORDER BY effective_from DESC NULLS LAST LIMIT 1`,
        [bailiffUserId],
      )
      .catch(() => []);
    const feeRule = feeRuleRows?.[0] || null;

    return {
      user: user
        ? {
            id: user.id,
            email: user.email,
            fullName: user.full_name,
            role: user.role,
            bailiffOfficeId: user.bailiff_office_id,
            createdAt: user.created_at,
          }
        : null,
      office: office
        ? {
            id: office.id,
            name: office.name,
            lawyerCardNumber: office.lawyer_card_number,
            address: office.address,
            city: office.city,
            governorate: office.governorate,
            phone: office.phone,
            email: office.email,
            status: office.status,
            createdAt: office.created_at,
          }
        : null,
      legalStats: {
        inProgress: Number(counters?.[0]?.in_progress || 0),
        resubmitted: Number(counters?.[0]?.resubmitted || 0),
        published: Number(counters?.[0]?.published || 0),
        rejected: Number(counters?.[0]?.rejected || 0),
        total: Number(counters?.[0]?.total || 0),
      },
      cancellationStats: {
        approved: Number(cancelStats?.[0]?.approved || 0),
        rejected: Number(cancelStats?.[0]?.rejected || 0),
        pending: Number(cancelStats?.[0]?.pending || 0),
      },
      /** P10-FIX (2026-05-25) : métriques financières réelles */
      financialStats: {
        validatedSalesCount: Number(gmvStats?.[0]?.validated_sales_count || 0),
        soldLotsCount: Number(gmvStats?.[0]?.sold_lots_count || 0),
        gmvTotal: parseFloat(String(gmvStats?.[0]?.gmv_total || '0')),
      },
      /** Rémunération huissier — lecture seule (montants à préciser). */
      remuneration: {
        // Flow A (vente créée par un vendeur) : forfait négocié hors ligne.
        forfaitSellerSales: null, // à négocier
        // Flow B (vente créée par l'huissier) : commission %.
        commissionRateOwnSales:
          feeRule?.percentage_rate != null
            ? parseFloat(String(feeRule.percentage_rate))
            : null, // à définir
        commissionPricingMode: feeRule?.pricing_mode ?? null,
        status: feeRule?.percentage_rate != null ? 'configured' : 'to_be_defined',
      },
    };
  }

  @Get('interventions')
  async getInterventions(@Req() req: any) {
    const u = req?.user || {};
    const bailiffUserId: string | null = u.id || u.sub || null;
    if (!bailiffUserId) {
      return [];
    }

    // Agrège : assignations legal + décisions cancellation
    const rows = await this.dataSource
      .query(
        `(
          SELECT
            'legal'        AS source,
            lrh.id         AS id,
            lrh.action     AS action,
            lrh.sale_id    AS entity_id,
            lrh.to_status  AS new_status,
            lrh.from_status AS previous_status,
            lrh.created_at AS created_at,
            lrh.notes      AS notes,
            s.title        AS entity_label
          FROM mazadtn.legal_review_history lrh
          LEFT JOIN mazadtn.sales s ON s.id = lrh.sale_id
          -- Exclut l'historique des ventes supprimées (soft-delete) du flux d'activité.
          WHERE lrh.actor_id = $1 AND s.deleted_at IS NULL
        )
        UNION ALL
        (
          SELECT
            'cancellation' AS source,
            cr.id          AS id,
            CONCAT('bailiff_', LOWER(COALESCE(cr.bailiff_decision, 'pending'))) AS action,
            cr.entity_id   AS entity_id,
            cr.bailiff_decision AS new_status,
            cr.status      AS previous_status,
            cr.bailiff_decision_at AS created_at,
            cr.bailiff_decision_reason AS notes,
            cr.entity_type AS entity_label
          FROM mazadtn.cancellation_requests cr
          WHERE cr.bailiff_decision_by = $1
        )
        ORDER BY created_at DESC NULLS LAST
        LIMIT 200`,
        [bailiffUserId],
      )
      .catch(() => []);

    return rows || [];
  }
}
