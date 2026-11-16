import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { supervisorSaleIds } from '../../common/supervisor-scope.util';

@Controller('supervisors')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
export class SupervisorsController {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /**
   * GET /supervisors/me/sellers
   * Liste des vendeurs assignés au superviseur courant (déduit du JWT).
   * Utilisé par le formulaire "Créer une vente" de l'espace superviseur
   * pour proposer un dropdown limité aux vendeurs du superviseur connecté.
   *
   * Note : route déclarée AVANT les routes avec :supervisorId pour que
   * Nest ne parse pas "me" comme un UUID.
   */
  @Get('me/sellers')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPERVISOR,
  )
  async getMySellers(@Req() req: any) {
    const u = req?.user || {};
    const supervisorId = u.id || u.sub;
    if (!supervisorId) {
      throw new ForbiddenException('Identifiant superviseur introuvable dans le token.');
    }
    const role = String(u.role || '').toLowerCase();

    // Admin / super_admin : on retourne TOUS les vendeurs (pratique pour
    // les tests / création de vente pour le compte d'un superviseur)
    if (role === 'admin' || role === 'super_admin' || role === 'superadmin' || role === 'administrator') {
      const all = await this.dataSource.query(
        `SELECT sel.id AS seller_id, sel.user_id,
                COALESCE(sel.display_name, sel.company_name, u.email) AS seller_name,
                sel.company_name, sel.seller_type, u.email AS user_email,
                u.last_login_at, u.last_seen_at,
                NULL::timestamptz AS assigned_at
         FROM mazadtn.sellers sel
         LEFT JOIN mazadtn.users u ON u.id = sel.user_id
         ORDER BY seller_name ASC
         LIMIT 500`,
      );
      return (all || []).map((r: any) => ({
        sellerId: r.seller_id,
        userId: r.user_id,
        sellerName: r.seller_name,
        companyName: r.company_name,
        sellerType: r.seller_type,
        userEmail: r.user_email,
        lastLoginAt: r.last_login_at,
        lastSeenAt: r.last_seen_at,
        assignedAt: r.assigned_at,
      }));
    }

    // Superviseur : uniquement ses vendeurs assignés
    const rows = await this.dataSource.query(
      `SELECT ss.assigned_at, ss.assigned_by,
              sel.id AS seller_id, sel.user_id,
              COALESCE(sel.display_name, sel.company_name, u.email) AS seller_name,
              sel.company_name, sel.seller_type, u.email AS user_email,
              u.last_login_at, u.last_seen_at
       FROM mazadtn.supervisor_sellers ss
       JOIN mazadtn.sellers sel ON sel.id = ss.seller_id
       LEFT JOIN mazadtn.users u ON u.id = sel.user_id
       WHERE ss.supervisor_user_id = $1
       ORDER BY seller_name ASC`,
      [supervisorId],
    );
    return (rows || []).map((r: any) => ({
      sellerId: r.seller_id,
      userId: r.user_id,
      sellerName: r.seller_name,
      companyName: r.company_name,
      sellerType: r.seller_type,
      userEmail: r.user_email,
      lastLoginAt: r.last_login_at,
      lastSeenAt: r.last_seen_at,
      assignedAt: r.assigned_at,
      assignedBy: r.assigned_by,
    }));
  }

  /**
   * GET /supervisors/me/corrections
   * ADDITIF (lecture seule) — « Corrections à traiter » : révisions juridiques REFUSÉES
   * par l'huissier (legal_reviews.status='rejected' + motif). Aujourd'hui listées nulle part
   * pour le superviseur (listPendingSales exclut 'rejected'). Superviseur/admin.
   */
  @Get('me/corrections')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  async getMyCorrections(@Req() req: any) {
    // PÉRIMÈTRE : un superviseur ne voit QUE les corrections de SES ventes
    // (supervisorSaleIds). Admin / super_admin voient tout. Sans ce filtre, un
    // nouveau superviseur voyait les corrections GLOBALES (compteur « 7 » erroné).
    const u = req?.user || {};
    const role = String(u.role || '').toLowerCase();
    const isGlobal =
      role === 'admin' ||
      role === 'super_admin' ||
      role === 'superadmin' ||
      role === 'administrator';

    let scopeClause = '';
    const params: any[] = [];
    if (!isGlobal) {
      const saleIds = await supervisorSaleIds(this.dataSource, u.id || u.sub);
      // Aucune vente dans le périmètre → aucune correction (jamais de vue globale).
      if (!saleIds.length) return [];
      params.push(saleIds);
      scopeClause = `AND r.sale_id = ANY($1::uuid[])`;
    }

    const rows = await this.dataSource
      .query(
        `
        SELECT
          r.id AS review_id, r.sale_id AS sale_id, r.status AS review_status,
          r.rejected_at AS rejected_at, r.rejection_reason AS rejection_reason,
          r.notes AS notes, r.bailiff_id AS bailiff_id, r.created_at AS created_at,
          s.title AS sale_title, s.status AS sale_status,
          CASE WHEN sr.sale_number IS NOT NULL
               THEN 'V-' || LPAD(sr.sale_number::text, 4, '0') ELSE NULL END AS sale_reference,
          COALESCE(NULLIF(TRIM(CONCAT(COALESCE(bu.first_name, ''), ' ', COALESCE(bu.last_name, ''))), ''), bu.email) AS bailiff_name
        FROM mazadtn.legal_reviews r
        LEFT JOIN mazadtn.sales s ON s.id = r.sale_id
        LEFT JOIN mazadtn.sale_references sr ON sr.sale_id = r.sale_id
        LEFT JOIN mazadtn.users bu ON bu.id = r.bailiff_id
        WHERE r.status = 'rejected'
          AND s.deleted_at IS NULL
          ${scopeClause}
        ORDER BY r.rejected_at DESC NULLS LAST, r.created_at DESC
        LIMIT 500
      `,
        params,
      )
      .catch(() => []);
    return (rows || []).map((r: any) => ({
      reviewId: r.review_id,
      saleId: r.sale_id,
      reviewStatus: r.review_status,
      saleTitle: r.sale_title,
      saleStatus: r.sale_status,
      saleReference: r.sale_reference || null,
      bailiffId: r.bailiff_id || null,
      bailiffName: r.bailiff_name || null,
      rejectionReason: r.rejection_reason || null,
      notes: r.notes || null,
      rejectedAt: r.rejected_at || null,
      createdAt: r.created_at,
    }));
  }

  /**
   * GET /supervisors/me/activity
   * ADDITIF (lecture seule) — « Historique des actions » : flux chronologique
   * (legal_review_history + cancellation_requests). PÉRIMÈTRE : un superviseur ne voit
   * QUE l'activité de SES ventes (supervisorSaleIds) — legal par sale_id, annulations
   * par entité (vente OU lot rattaché à une de ses ventes). Admin / super_admin = global.
   */
  @Get('me/activity')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  async getMyActivity(@Req() req: any) {
    const u = req?.user || {};
    const role = String(u.role || '').toLowerCase();
    const isGlobal =
      role === 'admin' ||
      role === 'super_admin' ||
      role === 'superadmin' ||
      role === 'administrator';

    let legalScope = '';
    let cancelScope = '';
    const params: any[] = [];
    if (!isGlobal) {
      const saleIds = await supervisorSaleIds(this.dataSource, u.id || u.sub);
      // Aucune vente dans le périmètre → aucune activité (jamais de vue globale).
      if (!saleIds.length) return [];
      params.push(saleIds);
      legalScope = `AND lrh.sale_id::text = ANY($1::text[])`;
      cancelScope = `WHERE (cr.entity_type = 'sale' AND cr.entity_id::text = ANY($1::text[]))
                        OR (cr.entity_type = 'lot' AND cr.entity_id::text IN (
                              SELECT l.id::text FROM mazadtn.lots l
                               WHERE l.sale_id::text = ANY($1::text[])))`;
    }

    const rows = await this.dataSource
      .query(
        `
        (
          SELECT 'legal' AS source, lrh.id::text AS id, lrh.action AS action,
                 lrh.sale_id::text AS entity_id, lrh.to_status AS new_status,
                 lrh.from_status AS previous_status, lrh.created_at AS created_at,
                 lrh.notes AS notes, s.title AS entity_label,
                 COALESCE(NULLIF(TRIM(CONCAT(COALESCE(au.first_name, ''), ' ', COALESCE(au.last_name, ''))), ''), au.email) AS actor_name
          FROM mazadtn.legal_review_history lrh
          LEFT JOIN mazadtn.sales s ON s.id = lrh.sale_id
          LEFT JOIN mazadtn.users au ON au.id = lrh.actor_id
          -- Exclut l'historique des ventes supprimées (soft-delete) du flux d'activité.
          WHERE s.deleted_at IS NULL
          ${legalScope}
        )
        UNION ALL
        (
          SELECT 'cancellation' AS source, cr.id::text AS id,
                 CONCAT('cancellation_', LOWER(COALESCE(cr.status, 'pending'))) AS action,
                 cr.entity_id::text AS entity_id, cr.status AS new_status,
                 NULL::text AS previous_status, cr.created_at AS created_at,
                 cr.reason AS notes, cr.entity_type AS entity_label,
                 NULL::text AS actor_name
          FROM mazadtn.cancellation_requests cr
          ${cancelScope}
        )
        ORDER BY created_at DESC NULLS LAST
        LIMIT 200
      `,
        params,
      )
      .catch(() => []);
    return (rows || []).map((r: any) => ({
      source: r.source,
      id: r.id,
      action: r.action,
      entityId: r.entity_id,
      entityLabel: r.entity_label || null,
      previousStatus: r.previous_status || null,
      newStatus: r.new_status || null,
      actorName: r.actor_name || null,
      notes: r.notes || null,
      createdAt: r.created_at,
    }));
  }

  /**
   * GET /supervisors/me/dashboard
   * ADDITIF (lecture seule) — « Tableau de bord » analytique : agrégats RÉELS
   * (ventes par statut, révisions par statut/huissier, lots par catégorie,
   * annulations par statut, GMV lots vendus). Superviseur/admin.
   */
  @Get('me/dashboard')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  async getMyDashboard(@Req() req: any) {
    const num = (v: any) => Number(v || 0);
    const u = req?.user || {};
    const role = String(u.role || '').toLowerCase();
    const uid = u.id || u.sub;

    // Périmètre (règle métier) : un SUPERVISEUR ne voit QUE ses ventes (créées par lui
    // ou ses vendeurs) → tous les agrégats filtrés sur ces sale_id. ADMIN/SUPER_ADMIN ⇒
    // chiffres GLOBAUX. Superviseur sans périmètre ⇒ dashboard vide (jamais global).
    let ids: string[] | null = null;
    if (role === 'supervisor') {
      ids = await supervisorSaleIds(this.dataSource, uid);
      if (!ids.length) {
        return {
          salesByStatus: [], reviewsByStatus: [], reviewsByBailiff: [],
          lotsByCategory: [], cancellationsByStatus: [],
          gmv: { soldLots: 0, gmvTotal: 0 },
        };
      }
    }
    const P: any[] = ids ? [ids] : [];
    const salesW = ids ? `WHERE id = ANY($1::uuid[])` : ``;
    const revW = ids ? `WHERE sale_id = ANY($1::uuid[])` : ``;
    const revBW = ids
      ? `WHERE r.bailiff_id IS NOT NULL AND r.sale_id = ANY($1::uuid[])`
      : `WHERE r.bailiff_id IS NOT NULL`;
    const lotsW = ids
      ? `WHERE deleted_at IS NULL AND sale_id = ANY($1::uuid[])`
      : `WHERE deleted_at IS NULL`;
    const cancW = ids ? `WHERE sale_id = ANY($1::uuid[])` : ``;

    const [salesByStatus, reviewsByStatus, reviewsByBailiff, lotsByCategory, cancellationsByStatus, gmv] =
      await Promise.all([
        this.dataSource.query(`SELECT COALESCE(NULLIF(status,''),'inconnu') AS k, COUNT(*) AS count FROM mazadtn.sales ${salesW} GROUP BY 1 ORDER BY count DESC`, P).catch(() => []),
        this.dataSource.query(`SELECT COALESCE(NULLIF(status,''),'inconnu') AS k, COUNT(*) AS count FROM mazadtn.legal_reviews ${revW} GROUP BY 1 ORDER BY count DESC`, P).catch(() => []),
        this.dataSource.query(`SELECT r.bailiff_id AS bailiff_id, COALESCE(NULLIF(TRIM(CONCAT(COALESCE(bu.first_name, ''), ' ', COALESCE(bu.last_name, ''))), ''), bu.email, 'Non assigné') AS bailiff_name, COUNT(*) AS count
                               FROM mazadtn.legal_reviews r LEFT JOIN mazadtn.users bu ON bu.id = r.bailiff_id
                               ${revBW} GROUP BY r.bailiff_id, bu.first_name, bu.last_name, bu.email ORDER BY count DESC LIMIT 12`, P).catch(() => []),
        this.dataSource.query(`SELECT COALESCE(NULLIF(category,''),'Autre') AS k, COUNT(*) AS count FROM mazadtn.lots ${lotsW} GROUP BY 1 ORDER BY count DESC LIMIT 12`, P).catch(() => []),
        this.dataSource.query(`SELECT COALESCE(NULLIF(status,''),'inconnu') AS k, COUNT(*) AS count FROM mazadtn.cancellation_requests ${cancW} GROUP BY 1 ORDER BY count DESC`, P).catch(() => []),
        this.dataSource.query(`SELECT COUNT(*) FILTER (WHERE status='sold') AS sold_lots,
                                      COALESCE(SUM(current_price::numeric) FILTER (WHERE status='sold'),0) AS gmv_total
                               FROM mazadtn.lots ${lotsW}`, P).catch(() => [{}]),
      ]);
    const kv = (rows: any[]) => (rows || []).map((r: any) => ({ key: r.k, count: num(r.count) }));
    return {
      salesByStatus: kv(salesByStatus),
      reviewsByStatus: kv(reviewsByStatus),
      reviewsByBailiff: (reviewsByBailiff || []).map((r: any) => ({ bailiffId: r.bailiff_id, bailiffName: r.bailiff_name, count: num(r.count) })),
      lotsByCategory: kv(lotsByCategory),
      cancellationsByStatus: kv(cancellationsByStatus),
      gmv: { soldLots: num(gmv?.[0]?.sold_lots), gmvTotal: parseFloat(String(gmv?.[0]?.gmv_total || '0')) },
    };
  }

  /** List all users with supervisor role */
  @Get()
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async listSupervisors() {
    const rows = await this.dataSource.query(
      `SELECT id, email, first_name, last_name, status, created_at
       FROM mazadtn.users
       WHERE role = 'supervisor'
       ORDER BY created_at DESC`,
    );
    return (rows || []).map((r: any) => ({
      id: r.id,
      email: r.email,
      firstName: r.first_name,
      lastName: r.last_name,
      status: r.status,
      createdAt: r.created_at,
    }));
  }

  /** Get sellers assigned to a supervisor */
  @Get(':supervisorId/sellers')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async getSupervisorSellers(@Param('supervisorId', new ParseUUIDPipe()) supervisorId: string) {
    const rows = await this.dataSource.query(
      `SELECT ss.id AS assignment_id, ss.assigned_at, ss.assigned_by,
              sel.id AS seller_id, sel.user_id,
              COALESCE(sel.display_name, sel.company_name, u.email) AS seller_name,
              sel.company_name, u.email AS user_email
       FROM mazadtn.supervisor_sellers ss
       JOIN mazadtn.sellers sel ON sel.id = ss.seller_id
       LEFT JOIN mazadtn.users u ON u.id = sel.user_id
       WHERE ss.supervisor_user_id = $1
       ORDER BY ss.assigned_at DESC`,
      [supervisorId],
    );
    return (rows || []).map((r: any) => ({
      assignmentId: r.assignment_id,
      assignedAt: r.assigned_at,
      assignedBy: r.assigned_by,
      sellerId: r.seller_id,
      userId: r.user_id,
      sellerName: r.seller_name,
      companyName: r.company_name,
      userEmail: r.user_email,
    }));
  }

  /** Assign a seller to a supervisor */
  @Post(':supervisorId/sellers')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async assignSeller(
    @Param('supervisorId', new ParseUUIDPipe()) supervisorId: string,
    @Body() body: { sellerId: string },
    @Req() req: any,
  ) {
    if (!body?.sellerId) {
      throw new NotFoundException('sellerId is required');
    }

    // Verify supervisor exists and has supervisor role
    const supRows = await this.dataSource.query(
      `SELECT id FROM mazadtn.users WHERE id = $1 AND role = 'supervisor' LIMIT 1`,
      [supervisorId],
    );
    if (!supRows?.length) {
      throw new NotFoundException('Superviseur introuvable ou rôle incorrect.');
    }

    // Verify seller exists
    const selRows = await this.dataSource.query(
      `SELECT id FROM mazadtn.sellers WHERE id = $1 LIMIT 1`,
      [body.sellerId],
    );
    if (!selRows?.length) {
      throw new NotFoundException('Vendeur introuvable.');
    }

    const assignedBy = req.user?.sub || req.user?.id || null;

    await this.dataSource.query(
      `INSERT INTO mazadtn.supervisor_sellers (supervisor_user_id, seller_id, assigned_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (supervisor_user_id, seller_id) DO NOTHING`,
      [supervisorId, body.sellerId, assignedBy],
    );

    return { success: true, supervisorId, sellerId: body.sellerId };
  }

  /** Remove a seller from a supervisor */
  @Delete(':supervisorId/sellers/:sellerId')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async removeSeller(
    @Param('supervisorId', new ParseUUIDPipe()) supervisorId: string,
    @Param('sellerId', new ParseUUIDPipe()) sellerId: string,
  ) {
    await this.dataSource.query(
      `DELETE FROM mazadtn.supervisor_sellers
       WHERE supervisor_user_id = $1 AND seller_id = $2`,
      [supervisorId, sellerId],
    );
    return { success: true };
  }

  /** List all sellers with their assigned supervisor (admin view) */
  @Get('sellers/all')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async getAllSellersWithSupervisors() {
    const rows = await this.dataSource.query(
      `SELECT
         sel.id AS seller_id,
         COALESCE(sel.display_name, sel.company_name, u.email) AS seller_name,
         sel.company_name, u.email AS user_email, u.id AS user_id,
         sup_u.id AS supervisor_id,
         sup_u.email AS supervisor_email,
         CONCAT(sup_u.first_name, ' ', sup_u.last_name) AS supervisor_name,
         ss.assigned_at
       FROM mazadtn.sellers sel
       LEFT JOIN mazadtn.users u ON u.id = sel.user_id
       LEFT JOIN mazadtn.supervisor_sellers ss ON ss.seller_id = sel.id
       LEFT JOIN mazadtn.users sup_u ON sup_u.id = ss.supervisor_user_id
       ORDER BY sel.created_at DESC`,
    );
    return (rows || []).map((r: any) => ({
      sellerId: r.seller_id,
      sellerName: r.seller_name,
      companyName: r.company_name,
      userEmail: r.user_email,
      userId: r.user_id,
      supervisorId: r.supervisor_id || null,
      supervisorEmail: r.supervisor_email || null,
      supervisorName: r.supervisor_name?.trim() || null,
      assignedAt: r.assigned_at || null,
    }));
  }

  /** Get sales accessible to a supervisor */
  @Get(':supervisorId/sales')
  async getSupervisorSales(@Param('supervisorId', new ParseUUIDPipe()) supervisorId: string) {
    const rows = await this.dataSource.query(
      `SELECT DISTINCT s.id, s.title, s.status, s.starts_at, s.ends_at,
              s.sale_type, s.created_at,
              sr.reference, sr.sale_number
       FROM mazadtn.sales s
       LEFT JOIN mazadtn.sale_references sr ON sr.sale_id = s.id
       LEFT JOIN mazadtn.seller_sales ssal ON ssal.real_sale_id = s.id
       LEFT JOIN mazadtn.sellers sel ON sel.user_id = ssal.seller_user_id
       LEFT JOIN mazadtn.supervisor_sellers ss ON ss.seller_id = sel.id
         AND ss.supervisor_user_id = $1
       WHERE s.deleted_at IS NULL
         AND (ss.supervisor_user_id IS NOT NULL
              OR s.created_by = $1)
       ORDER BY s.created_at DESC`,
      [supervisorId],
    );
    return (rows || []).map((r: any) => ({
      id: r.id,
      title: r.title,
      status: r.status,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      saleType: r.sale_type,
      createdAt: r.created_at,
      reference: r.reference || null,
      saleNumber: r.sale_number || null,
    }));
  }
}
