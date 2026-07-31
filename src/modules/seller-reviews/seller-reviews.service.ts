import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { SellerReview } from './entities/seller-review.entity';

// ── Types ────────────────────────────────────────────────────────────────────

export interface CreateReviewDto {
  lotId: string;
  ratingDescription: number;
  ratingCommunication: number;
  ratingDelivery: number;
  ratingReliability: number;
  comment?: string;
}

export type SellerBadge =
  | 'nouveau_vendeur'
  | 'bon_vendeur'
  | 'top_vendeur'
  | 'vendeur_a_risque'
  | 'vendeur_verifie';

// ── Helpers ──────────────────────────────────────────────────────────────────

function clamp(n: number): number {
  return Math.max(1, Math.min(5, Math.round(n)));
}

function computeOverall(
  d: number,
  c: number,
  del: number,
  r: number,
): number {
  return clamp((d + c + del + r) / 4);
}

function computeBadge(avg: number, count: number): SellerBadge {
  if (count < 5) return 'nouveau_vendeur';
  if (avg >= 4.5 && count >= 20) return 'top_vendeur';
  if (avg >= 4.0) return 'bon_vendeur';
  if (avg < 3.0) return 'vendeur_a_risque';
  return 'bon_vendeur';
}

/**
 * Trust score 0-100 (displayed as %)
 * = avg/5 × 60  +  min(volume/50,1) × 30  +  completionRate × 10
 */
function computeTrustScore(avg: number, totalReviews: number, completionRate = 1): number {
  if (totalReviews === 0) return 0;
  const volumeScore = Math.min(totalReviews / 50, 1);
  return Math.round((avg / 5) * 60 + volumeScore * 30 + completionRate * 10);
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class SellerReviewsService {
  constructor(
    @InjectRepository(SellerReview)
    private readonly repo: Repository<SellerReview>,
    @InjectDataSource()
    private readonly ds: DataSource,
  ) {}

  // ── Création d'un avis ─────────────────────────────────────────────────────

  async create(dto: CreateReviewDto, actor: any): Promise<any> {
    const buyerUserId: string = String(actor?.sub || actor?.id || '').trim();
    if (!buyerUserId || !UUID_RE.test(buyerUserId)) {
      throw new ForbiddenException('Utilisateur non authentifié.');
    }

    const { lotId } = dto;
    if (!lotId || !UUID_RE.test(lotId)) {
      throw new BadRequestException('lotId invalide.');
    }

    // Valider les notes (1-5 obligatoire)
    const ratings = [
      dto.ratingDescription,
      dto.ratingCommunication,
      dto.ratingDelivery,
      dto.ratingReliability,
    ];
    for (const r of ratings) {
      if (!Number.isInteger(r) || r < 1 || r > 5) {
        throw new BadRequestException(
          'Chaque critère doit être noté entre 1 et 5.',
        );
      }
    }

    // 1. Vérifier que le paiement est terminé ET que l'acheteur est le gagnant
    const paymentRows = await this.ds.query(
      `SELECT id, winner_user_id, lot_id, status
       FROM mazadtn.payments
       WHERE lot_id = $1 AND winner_user_id = $2
       LIMIT 1`,
      [lotId, buyerUserId],
    );

    if (!paymentRows?.length) {
      throw new ForbiddenException(
        "Vous n'avez pas remporté ce lot ou aucune commande n'existe.",
      );
    }

    const payment = paymentRows[0];
    if (payment.status !== 'paid') {
      throw new ForbiddenException(
        'Votre commande doit être finalisée (payée) pour pouvoir noter le vendeur.',
      );
    }

    // 2. Récupérer le lot → seller_id
    const lotRows = await this.ds.query(
      `SELECT id, seller_id FROM mazadtn.lots WHERE id = $1 LIMIT 1`,
      [lotId],
    );
    if (!lotRows?.length) {
      throw new NotFoundException('Lot introuvable.');
    }
    const sellerId: string = lotRows[0].seller_id;
    if (!sellerId) {
      throw new BadRequestException('Ce lot n\'est pas associé à un vendeur.');
    }

    // 3. Empêcher le vendeur de noter ses propres lots
    const sellerRows = await this.ds.query(
      `SELECT id FROM mazadtn.sellers WHERE id = $1 AND user_id = $2 LIMIT 1`,
      [sellerId, buyerUserId],
    );
    if (sellerRows?.length > 0) {
      throw new ForbiddenException(
        'Un vendeur ne peut pas noter ses propres lots.',
      );
    }

    // 4. Unicité : un avis par lot + acheteur
    const existing = await this.repo.findOne({
      where: { lotId, buyerUserId } as any,
    });
    if (existing) {
      throw new ConflictException(
        'Vous avez déjà noté ce vendeur pour cet achat.',
      );
    }

    // 5. Calculer la note globale
    const ratingOverall = computeOverall(
      dto.ratingDescription,
      dto.ratingCommunication,
      dto.ratingDelivery,
      dto.ratingReliability,
    );

    // 6. Créer l'avis
    const review = this.repo.create({
      sellerId,
      buyerUserId,
      lotId,
      paymentId: payment.id || null,
      ratingOverall,
      ratingDescription: dto.ratingDescription,
      ratingCommunication: dto.ratingCommunication,
      ratingDelivery: dto.ratingDelivery,
      ratingReliability: dto.ratingReliability,
      comment: dto.comment?.trim() || null,
      isVisible: true,
    });

    const saved = await this.repo.save(review);

    return this.formatReview(saved);
  }

  // ── Avis d'un vendeur (public — uniquement visibles) ───────────────────────

  async findBySeller(sellerId: string): Promise<any> {
    if (!sellerId || !UUID_RE.test(sellerId)) return this.emptyStats(sellerId);

    const rows = await this.ds.query(
      `SELECT
         sr.*,
         u.email         AS buyer_email,
         u.first_name    AS buyer_first_name,
         u.last_name     AS buyer_last_name,
         l.title         AS lot_title,
         l.reference     AS lot_reference
       FROM mazadtn.seller_reviews sr
       LEFT JOIN mazadtn.users  u ON u.id = sr.buyer_user_id
       LEFT JOIN mazadtn.lots   l ON l.id = sr.lot_id
       WHERE sr.seller_id = $1 AND sr.is_visible = true
       ORDER BY sr.created_at DESC
       LIMIT 200`,
      [sellerId],
    );

    const stats = this.computeStats(rows);

    return {
      sellerId,
      ...stats,
      reviews: rows.map((r: any) => this.formatRow(r)),
    };
  }

  // ── Mes avis (acheteur) ────────────────────────────────────────────────────

  async findMyReviews(buyerUserId: string): Promise<any[]> {
    if (!buyerUserId || !UUID_RE.test(buyerUserId)) return [];

    const rows = await this.ds.query(
      `SELECT
         sr.*,
         l.title                                         AS lot_title,
         l.reference                                     AS lot_reference,
         COALESCE(s.company_name, s.name, 'Vendeur')    AS seller_name
       FROM mazadtn.seller_reviews sr
       LEFT JOIN mazadtn.lots    l ON l.id = sr.lot_id
       LEFT JOIN mazadtn.sellers s ON s.id = sr.seller_id
       WHERE sr.buyer_user_id = $1
       ORDER BY sr.created_at DESC
       LIMIT 100`,
      [buyerUserId],
    );

    return rows.map((r: any) => ({
      ...this.formatRow(r),
      lotTitle: r.lot_title || '',
      lotReference: r.lot_reference || '',
      sellerName: r.seller_name || 'Vendeur',
    }));
  }

  // ── Vérifier si l'acheteur peut noter un paiement ─────────────────────────

  async canReview(
    paymentId: string,
    buyerUserId: string,
  ): Promise<{ canReview: boolean; reason?: string }> {
    if (!paymentId || !UUID_RE.test(paymentId)) {
      return { canReview: false, reason: 'paymentId invalide.' };
    }
    if (!buyerUserId || !UUID_RE.test(buyerUserId)) {
      return { canReview: false, reason: 'Utilisateur non authentifié.' };
    }

    const payRows = await this.ds.query(
      `SELECT id, lot_id, winner_user_id, status
       FROM mazadtn.payments
       WHERE id = $1 AND winner_user_id = $2
       LIMIT 1`,
      [paymentId, buyerUserId],
    );

    if (!payRows?.length) {
      return { canReview: false, reason: 'Commande introuvable.' };
    }
    if (payRows[0].status !== 'paid') {
      return {
        canReview: false,
        reason: 'La commande doit être finalisée pour pouvoir noter.',
      };
    }

    const lotId = payRows[0].lot_id;
    const existing = await this.repo.findOne({
      where: { lotId, buyerUserId } as any,
    });
    if (existing) {
      return { canReview: false, reason: 'Vous avez déjà noté ce vendeur.' };
    }

    return { canReview: true };
  }

  // ── Admin : masquer / afficher ─────────────────────────────────────────────

  async hide(id: string): Promise<any> {
    const review = await this.findOrFail(id);
    review.isVisible = false;
    const saved = await this.repo.save(review);
    return this.formatReview(saved);
  }

  async show(id: string): Promise<any> {
    const review = await this.findOrFail(id);
    review.isVisible = true;
    const saved = await this.repo.save(review);
    return this.formatReview(saved);
  }

  // ── Admin : liste tous les avis ────────────────────────────────────────────

  async findAll(page = 1, limit = 50): Promise<any> {
    const offset = (page - 1) * limit;
    const rows = await this.ds.query(
      `SELECT
         sr.*,
         u.email         AS buyer_email,
         u.first_name    AS buyer_first_name,
         u.last_name     AS buyer_last_name,
         l.title                                      AS lot_title,
         COALESCE(s.company_name, s.name, 'Vendeur') AS seller_company
       FROM mazadtn.seller_reviews sr
       LEFT JOIN mazadtn.users  u ON u.id = sr.buyer_user_id
       LEFT JOIN mazadtn.lots    l ON l.id = sr.lot_id
       LEFT JOIN mazadtn.sellers s ON s.id = sr.seller_id
       ORDER BY sr.created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset],
    );

    const total = await this.repo.count();
    return {
      total,
      page,
      limit,
      data: rows.map((r: any) => this.formatRow(r, true)),
    };
  }

  // ── Stats publiques d'un vendeur (pour fiche vendeur) ─────────────────────

  async getSellerStats(sellerId: string): Promise<any> {
    if (!sellerId || !UUID_RE.test(sellerId)) return this.emptyStats(sellerId);

    const rows = await this.ds.query(
      `SELECT rating_overall
       FROM mazadtn.seller_reviews
       WHERE seller_id = $1 AND is_visible = true`,
      [sellerId],
    );

    return { sellerId, ...this.computeStats(rows) };
  }

  /**
   * Batch stats pour plusieurs vendeurs — évite N+1 dans findActive().
   * Retourne une Map<sellerId, stats>.
   */
  async getStatsForSellers(sellerIds: string[]): Promise<Map<string, any>> {
    const map = new Map<string, any>();
    if (!sellerIds.length) return map;

    const valid = sellerIds.filter((id) => UUID_RE.test(id));
    if (!valid.length) return map;

    const rows = await this.ds.query(
      `SELECT seller_id, rating_overall
       FROM mazadtn.seller_reviews
       WHERE seller_id = ANY($1) AND is_visible = true`,
      [valid],
    );

    // Group by seller
    const grouped = new Map<string, any[]>();
    for (const r of rows) {
      const sid = String(r.seller_id);
      if (!grouped.has(sid)) grouped.set(sid, []);
      grouped.get(sid)!.push(r);
    }

    for (const [sid, sellerRows] of grouped.entries()) {
      map.set(sid, { sellerId: sid, ...this.computeStats(sellerRows) });
    }

    return map;
  }

  // ── Privé ──────────────────────────────────────────────────────────────────

  private async findOrFail(id: string): Promise<SellerReview> {
    const r = await this.repo.findOne({ where: { id } as any });
    if (!r) throw new NotFoundException(`Avis ${id} introuvable.`);
    return r;
  }

  private computeStats(rows: any[]): {
    averageRating: number;
    totalReviews: number;
    breakdown: Record<string, number>;
    badge: SellerBadge;
    trustScore: number;
  } {
    const count = rows.length;
    if (count === 0) {
      return {
        averageRating: 0,
        totalReviews: 0,
        breakdown: { '5': 0, '4': 0, '3': 0, '2': 0, '1': 0 },
        badge: 'nouveau_vendeur',
        trustScore: 0,
      };
    }

    const sum = rows.reduce(
      (acc: number, r: any) => acc + Number(r.rating_overall || r.ratingOverall || 0),
      0,
    );
    const avg = Math.round((sum / count) * 10) / 10;

    const breakdown: Record<string, number> = {
      '5': 0, '4': 0, '3': 0, '2': 0, '1': 0,
    };
    rows.forEach((r: any) => {
      const k = String(r.rating_overall || r.ratingOverall || 1);
      if (breakdown[k] !== undefined) breakdown[k]++;
    });

    return {
      averageRating: avg,
      totalReviews: count,
      breakdown,
      badge: computeBadge(avg, count),
      trustScore: computeTrustScore(avg, count),
    };
  }

  private emptyStats(sellerId: string) {
    return {
      sellerId,
      averageRating: 0,
      totalReviews: 0,
      breakdown: { '5': 0, '4': 0, '3': 0, '2': 0, '1': 0 },
      badge: 'nouveau_vendeur' as SellerBadge,
      trustScore: 0,
      reviews: [],
    };
  }

  private formatReview(r: SellerReview): any {
    return {
      id: r.id,
      sellerId: r.sellerId,
      buyerUserId: r.buyerUserId,
      lotId: r.lotId,
      paymentId: r.paymentId,
      ratingOverall: r.ratingOverall,
      ratingDescription: r.ratingDescription,
      ratingCommunication: r.ratingCommunication,
      ratingDelivery: r.ratingDelivery,
      ratingReliability: r.ratingReliability,
      comment: r.comment || null,
      isVisible: r.isVisible,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  private formatRow(r: any, admin = false): any {
    const firstName = r.buyer_first_name || '';
    const lastName = r.buyer_last_name || '';
    const initials =
      [firstName, lastName]
        .filter(Boolean)
        .map((s: string) => s[0])
        .join('')
        .toUpperCase() || '?';

    return {
      id: r.id,
      sellerId: r.seller_id,
      buyerUserId: admin ? r.buyer_user_id : undefined,
      buyerInitials: initials,
      buyerName: admin
        ? `${firstName} ${lastName}`.trim() || r.buyer_email || ''
        : initials,
      lotId: r.lot_id,
      lotTitle: r.lot_title || '',
      lotReference: r.lot_reference || '',
      paymentId: r.payment_id || null,
      ratingOverall: Number(r.rating_overall),
      ratingDescription: Number(r.rating_description),
      ratingCommunication: Number(r.rating_communication),
      ratingDelivery: Number(r.rating_delivery),
      ratingReliability: Number(r.rating_reliability),
      comment: r.comment || null,
      isVisible: r.is_visible,
      createdAt: r.created_at,
    };
  }
}
