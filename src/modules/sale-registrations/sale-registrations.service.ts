/**
 * SaleRegistrationsService
 *
 * Gère les inscriptions des acheteurs aux ventes.
 *
 * Règles métier :
 *  - Tout acheteur doit s'inscrire à une vente avant de pouvoir enchérir sur un lot.
 *  - Si la vente a caution_enabled=true, l'inscription passe par « pending_payment »
 *    jusqu'au paiement de la caution, puis bascule en « approved ».
 *  - Si la vente a caution_enabled=false, l'inscription est immédiatement « approved ».
 *  - L'inscription est idempotente : appeler register() plusieurs fois retourne
 *    simplement l'inscription existante.
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { RegisterForSaleDto } from './dto/register-for-sale.dto';
import type { PayCautionDto } from './dto/pay-caution.dto';

@Injectable()
export class SaleRegistrationsService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  // ─────────────────────────────────────────────────────────────────────────
  // Inscription acheteur
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Inscrit un acheteur à une vente.
   * - Si déjà inscrit → retourne l'inscription existante (idempotent).
   * - Si caution_enabled → status='pending_payment'
   * - Sinon → status='approved'
   */
  async register(
    saleId: string,
    buyerUserId: string,
    buyerEmail: string,
    dto?: RegisterForSaleDto,
  ) {
    // 1. Vérifier que la vente existe et est accessible
    const saleRows = await this.dataSource.query(
      `SELECT id, title, status, caution_enabled, deposit_amount, ends_at
       FROM mazadtn.sales
       WHERE id = $1 LIMIT 1`,
      [saleId],
    );

    if (!saleRows?.length) {
      throw new NotFoundException('Vente introuvable');
    }

    const sale = saleRows[0];

    // ── Critères VENTE (RG inscription vente) ──
    // V1 : vente non annulée. On accepte l'inscription dès la phase "preparation"
    // (pré-inscriptions), mais pas si la vente est annulée.
    if (sale.status === 'cancelled') {
      throw new BadRequestException('Cette vente est annulée, les inscriptions ne sont pas possibles.');
    }
    // V2 : vente non terminée — fenêtre d'inscription ouverte jusqu'à la FIN de la
    // vente. Fermée si statut terminal ou si ends_at est dépassé.
    const CLOSED_STATUSES = ['closed', 'finished', 'ended', 'sold', 'unsold'];
    const endsAt = sale.ends_at ? new Date(sale.ends_at) : null;
    if (CLOSED_STATUSES.includes(sale.status) || (endsAt && endsAt.getTime() < Date.now())) {
      throw new BadRequestException('Cette vente est terminée, les inscriptions sont closes.');
    }

    // 2. Idempotence — si déjà inscrit, retourner l'inscription existante.
    // Les critères sont évalués à la PREMIÈRE création uniquement.
    const existing = await this.dataSource.query(
      `SELECT * FROM mazadtn.sale_registrations
       WHERE sale_id = $1 AND buyer_user_id = $2 LIMIT 1`,
      [saleId, buyerUserId],
    );

    if (existing?.length) {
      return this.normalize(existing[0]);
    }

    // ── Critères ACHETEUR (RG inscription vente) ──
    const buyerRows = await this.dataSource.query(
      `SELECT status, is_email_verified FROM mazadtn.users WHERE id = $1 LIMIT 1`,
      [buyerUserId],
    );
    if (!buyerRows?.length) {
      throw new NotFoundException('Compte acheteur introuvable.');
    }
    const buyer = buyerRows[0];
    // A2 : compte actif (non suspendu/archivé/désactivé/en attente).
    if (String(buyer.status ?? '').toLowerCase() !== 'active') {
      throw new ForbiddenException(
        "Votre compte n'est pas actif. Contactez le support pour vous inscrire à une vente.",
      );
    }
    // A3 : email vérifié.
    const emailVerified = buyer.is_email_verified === true || buyer.is_email_verified === 't';
    if (!emailVerified) {
      throw new ForbiddenException(
        'Vous devez confirmer votre adresse e-mail avant de vous inscrire à une vente.',
      );
    }
    // A4 : acceptation « CGV + conditions de la vente » (case unique).
    if (dto?.accept_terms !== true) {
      throw new BadRequestException(
        'Vous devez accepter les CGV et les conditions de la vente pour vous inscrire.',
      );
    }

    // 3. Déterminer le statut initial et le montant de caution
    const cautionEnabled = sale.caution_enabled === true || sale.caution_enabled === 't';
    const cautionAmount = cautionEnabled
      ? Number(sale.deposit_amount ?? 0)
      : 0;
    const initialStatus = cautionEnabled ? 'pending_payment' : 'approved';

    const buyerName = String(dto?.buyer_name || '').trim();

    // 4. Créer l'inscription
    const rows = await this.dataSource.query(
      `INSERT INTO mazadtn.sale_registrations (
         id, sale_id, buyer_user_id, buyer_email, buyer_name,
         status, caution_amount, caution_paid,
         terms_accepted_at, registered_at, updated_at
       )
       VALUES (
         gen_random_uuid(), $1, $2, $3, $4,
         $5, $6, $7,
         NOW(), NOW(), NOW()
       )
       ON CONFLICT (sale_id, buyer_user_id) DO UPDATE
         SET updated_at = NOW()
       RETURNING *`,
      [
        saleId,
        buyerUserId,
        buyerEmail,
        buyerName,
        initialStatus,
        cautionAmount,
        !cautionEnabled, // caution_paid=true si pas de caution requise
      ],
    );

    return this.normalize(rows[0]);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Paiement de la caution
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Enregistre le paiement de la caution.
   * Passe le statut de 'pending_payment' → 'approved'.
   */
  async payCaution(
    saleId: string,
    buyerUserId: string,
    dto: PayCautionDto,
  ) {
    const rows = await this.dataSource.query(
      `SELECT * FROM mazadtn.sale_registrations
       WHERE sale_id = $1 AND buyer_user_id = $2 LIMIT 1`,
      [saleId, buyerUserId],
    );

    if (!rows?.length) {
      throw new NotFoundException(
        "Vous n'êtes pas inscrit à cette vente. Inscrivez-vous d'abord.",
      );
    }

    const reg = rows[0];

    if (reg.status === 'approved') {
      return this.normalize(reg); // Déjà approuvé — idempotent
    }

    if (reg.status === 'rejected') {
      throw new ForbiddenException(
        'Votre inscription a été rejetée. Contactez le vendeur.',
      );
    }

    if (reg.status !== 'pending_payment') {
      throw new BadRequestException(
        `Impossible de payer la caution : statut actuel = ${reg.status}`,
      );
    }

    // F-PAY-1 (audit sécurité 2026-11-16) : tant que l'encaissement réel (PSP)
    // n'est pas actif (`ONLINE_PAYMENT_ENABLED` OFF), on INTERDIT l'auto-approbation
    // de la caution sur simple déclaration de l'acheteur — sinon il déverrouille
    // l'enchère (BidsService exige status='approved') SANS déposer la garantie.
    // La caution est validée par l'admin (approveRegistration) après réception du
    // virement. Aligné sur payments.processPayment (même garde).
    if (String(process.env.ONLINE_PAYMENT_ENABLED || '').toLowerCase() !== 'true') {
      throw new BadRequestException({
        error: 'ONLINE_CAUTION_DISABLED',
        message:
          "Le paiement en ligne de la caution n'est pas disponible pour le moment. Réglez la caution par VIREMENT BANCAIRE (RIB indiqué lors de l'inscription) ; votre inscription sera validée par notre équipe dès réception du virement.",
      });
    }

    const updated = await this.dataSource.query(
      `UPDATE mazadtn.sale_registrations
       SET
         status = 'approved',
         caution_paid = true,
         caution_paid_at = NOW(),
         caution_payment_method = $3,
         caution_transaction_ref = $4,
         notes = COALESCE(NULLIF($5, ''), notes),
         updated_at = NOW()
       WHERE sale_id = $1 AND buyer_user_id = $2
       RETURNING *`,
      [
        saleId,
        buyerUserId,
        dto.payment_method,
        dto.transaction_ref ?? null,
        dto.notes ?? '',
      ],
    );

    return this.normalize(updated[0]);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Lecture
  // ─────────────────────────────────────────────────────────────────────────

  /** Récupère l'inscription d'un acheteur pour une vente donnée. */
  async getMyRegistration(saleId: string, buyerUserId: string) {
    const rows = await this.dataSource.query(
      `SELECT * FROM mazadtn.sale_registrations
       WHERE sale_id = $1 AND buyer_user_id = $2 LIMIT 1`,
      [saleId, buyerUserId],
    );

    if (!rows?.length) return null;
    return this.normalize(rows[0]);
  }

  /** Vérifie si un acheteur est approuvé pour une vente (utilisé par BidsService). */
  async isApprovedForSale(saleId: string, buyerUserId: string): Promise<boolean> {
    const rows = await this.dataSource.query(
      `SELECT status FROM mazadtn.sale_registrations
       WHERE sale_id = $1 AND buyer_user_id = $2 LIMIT 1`,
      [saleId, buyerUserId],
    );
    return rows?.length > 0 && rows[0].status === 'approved';
  }

  /**
   * Retourne le motif de blocage d'un acheteur pour une enchère.
   * null = peut enchérir.
   */
  async getBidBlockReason(
    saleId: string,
    buyerUserId: string,
  ): Promise<string | null> {
    const rows = await this.dataSource.query(
      `SELECT status FROM mazadtn.sale_registrations
       WHERE sale_id = $1 AND buyer_user_id = $2 LIMIT 1`,
      [saleId, buyerUserId],
    );

    if (!rows?.length) {
      return "Vous n'êtes pas inscrit à cette vente. Inscrivez-vous d'abord pour pouvoir enchérir.";
    }

    const { status } = rows[0];
    if (status === 'approved') return null;
    if (status === 'pending_payment') {
      return 'Votre inscription est en attente de paiement de la caution. Réglez la caution pour accéder aux enchères.';
    }
    if (status === 'rejected') {
      return 'Votre inscription à cette vente a été rejetée. Contactez le vendeur.';
    }
    return `Votre inscription n'est pas encore validée (statut : ${status}).`;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Admin
  // ─────────────────────────────────────────────────────────────────────────

  // Statuts d'inscription reconnus (pour le filtre de la lecture admin).
  private static readonly REGISTRATION_STATUSES = [
    'pending_payment',
    'approved',
    'rejected',
    'cancelled',
  ];

  /**
   * F-AUTHZ-REG (audit sécurité 2026-11-16) : scoping propriétaire OBLIGATOIRE.
   * Sans ce contrôle, tout compte vendeur (auto-inscriptible) énumérait la PII
   * (e-mails, user_id, statut caution) de TOUS les acheteurs de N'IMPORTE QUELLE
   * vente via un saleId arbitraire. Un vendeur ne voit que les ventes qu'il a
   * créées ; admin/super_admin gardent l'accès global.
   *
   * Helper partagé : compteur, résumé paginé ET liste complète passent TOUS par
   * ce même contrôle, pour garantir un périmètre identique.
   */
  private async assertCanReadRegistrations(
    saleId: string,
    actor?: { userId?: string | null; role?: string | null },
  ): Promise<void> {
    const role = String(actor?.role || '').toLowerCase();
    const isPrivileged = role === 'admin' || role === 'super_admin';
    if (isPrivileged) return;

    const owns = await this.dataSource.query(
      `SELECT 1 FROM mazadtn.sales WHERE id = $1 AND created_by = $2 LIMIT 1`,
      [saleId, actor?.userId ?? null],
    );
    if (!owns?.length) {
      throw new ForbiddenException(
        'Accès refusé : cette vente ne vous appartient pas.',
      );
    }
  }

  /** Liste toutes les inscriptions pour une vente (admin/vendeur propriétaire). */
  async getRegistrationsForSale(
    saleId: string,
    actor?: { userId?: string | null; role?: string | null },
  ) {
    await this.assertCanReadRegistrations(saleId, actor);

    const rows = await this.dataSource.query(
      `SELECT * FROM mazadtn.sale_registrations
       WHERE sale_id = $1
       ORDER BY registered_at DESC`,
      [saleId],
    );
    return rows.map((r: any) => this.normalize(r));
  }

  /**
   * Compteur d'inscriptions d'une vente, TOUS STATUTS confondus.
   * Même périmètre que la liste (scoping propriétaire). Utilisé par le panneau
   * admin pour afficher le total de la vente sélectionnée.
   */
  async countRegistrationsForSale(
    saleId: string,
    actor?: { userId?: string | null; role?: string | null },
  ): Promise<{ total: number }> {
    await this.assertCanReadRegistrations(saleId, actor);

    const rows = await this.dataSource.query(
      `SELECT COUNT(*)::int AS total
       FROM mazadtn.sale_registrations
       WHERE sale_id = $1`,
      [saleId],
    );
    return { total: Number(rows?.[0]?.total ?? 0) };
  }

  /**
   * Lecture admin ciblée : résumé paginé des inscriptions d'une vente.
   * Renvoie UNIQUEMENT les champs affichés (prénom, nom, date, statut) — pas
   * d'e-mail, d'user_id ni de détails caution (minimisation PII). Pagination et
   * filtre statut côté serveur. `total` reste le total tous statuts ; `filtered`
   * est le total sous le filtre actif.
   */
  async getRegistrationsSummary(
    saleId: string,
    actor?: { userId?: string | null; role?: string | null },
    opts?: { page?: number; pageSize?: number; status?: string | null },
  ): Promise<{
    total: number;
    filtered: number;
    page: number;
    pageSize: number;
    items: Array<{
      id: string;
      first_name: string;
      last_name: string;
      registered_at: any;
      status: string;
    }>;
  }> {
    await this.assertCanReadRegistrations(saleId, actor);

    // Validation / normalisation des paramètres de pagination.
    const page = Math.max(1, Math.trunc(Number(opts?.page) || 1));
    const rawSize = Math.trunc(Number(opts?.pageSize) || 20);
    const pageSize = Math.min(100, Math.max(1, rawSize));
    const offset = (page - 1) * pageSize;

    // Filtre statut : ignoré s'il n'est pas dans la liste blanche.
    const statusRaw = String(opts?.status ?? '').trim().toLowerCase();
    const status =
      statusRaw &&
      SaleRegistrationsService.REGISTRATION_STATUSES.includes(statusRaw)
        ? statusRaw
        : null;

    // Total TOUS statuts (= compteur du panneau).
    const totalRows = await this.dataSource.query(
      `SELECT COUNT(*)::int AS total
       FROM mazadtn.sale_registrations
       WHERE sale_id = $1`,
      [saleId],
    );
    const total = Number(totalRows?.[0]?.total ?? 0);

    // Total sous le filtre actif.
    let filtered = total;
    if (status) {
      const fRows = await this.dataSource.query(
        `SELECT COUNT(*)::int AS c
         FROM mazadtn.sale_registrations
         WHERE sale_id = $1 AND status = $2`,
        [saleId, status],
      );
      filtered = Number(fRows?.[0]?.c ?? 0);
    }

    // Page de résultats — jointure users pour prénom/nom, repli sur buyer_name.
    const params: any[] = [saleId];
    let where = 'sr.sale_id = $1';
    if (status) {
      params.push(status);
      where += ` AND sr.status = $${params.length}`;
    }
    params.push(pageSize);
    const limitIdx = params.length;
    params.push(offset);
    const offsetIdx = params.length;

    const rows = await this.dataSource.query(
      `SELECT
         sr.id,
         sr.status,
         sr.registered_at,
         COALESCE(NULLIF(TRIM(u.first_name), ''), '') AS first_name,
         COALESCE(NULLIF(TRIM(u.last_name), ''), NULLIF(TRIM(sr.buyer_name), ''), '') AS last_name
       FROM mazadtn.sale_registrations sr
       LEFT JOIN mazadtn.users u ON u.id = sr.buyer_user_id
       WHERE ${where}
       ORDER BY sr.registered_at DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      params,
    );

    return {
      total,
      filtered,
      page,
      pageSize,
      items: rows.map((r: any) => ({
        id: r.id,
        first_name: r.first_name ?? '',
        last_name: r.last_name ?? '',
        registered_at: r.registered_at,
        status: r.status,
      })),
    };
  }

  /** Admin approuve manuellement une inscription (ex : après vérification cheque). */
  async approveRegistration(registrationId: string) {
    const rows = await this.dataSource.query(
      `UPDATE mazadtn.sale_registrations
       SET status = 'approved', updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [registrationId],
    );
    if (!rows?.length) throw new NotFoundException('Inscription introuvable');
    return this.normalize(rows[0]);
  }

  /** Admin rejette une inscription. */
  async rejectRegistration(registrationId: string, reason?: string) {
    const rows = await this.dataSource.query(
      `UPDATE mazadtn.sale_registrations
       SET status = 'rejected',
           notes = COALESCE(NULLIF($2, ''), notes),
           updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [registrationId, reason ?? ''],
    );
    if (!rows?.length) throw new NotFoundException('Inscription introuvable');
    return this.normalize(rows[0]);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Helpers
  // ─────────────────────────────────────────────────────────────────────────

  private normalize(row: any) {
    return {
      id: row.id,
      sale_id: row.sale_id,
      buyer_user_id: row.buyer_user_id,
      buyer_email: row.buyer_email ?? '',
      buyer_name: row.buyer_name ?? '',
      status: row.status,
      caution_amount: Number(row.caution_amount ?? 0),
      caution_paid: row.caution_paid === true || row.caution_paid === 't',
      caution_paid_at: row.caution_paid_at ?? null,
      caution_payment_method: row.caution_payment_method ?? null,
      caution_transaction_ref: row.caution_transaction_ref ?? null,
      terms_accepted_at: row.terms_accepted_at ?? null,
      registered_at: row.registered_at,
      updated_at: row.updated_at,
      notes: row.notes ?? null,
    };
  }
}
