/**
 * CrmScoringService — scoring CRM MVP, simple et NON BLOQUANT.
 *
 * - `computeScores()` est une fonction PURE (aucun I/O) → testable unitairement.
 * - `loadAggregates()` lit en LECTURE SEULE les tables métier (bids/payments/
 *   lots/sales/seller_reviews) via le DataSource. Aucune écriture, aucune FK.
 * - `calculateCrmScores()` combine les deux. Toute erreur est isolée par
 *   l'appelant (try/catch) : le scoring ne doit JAMAIS bloquer un workflow.
 *
 * Règles MVP (spec) :
 *   trust_score ↑ si paiements OK, ↓ si impayés/litiges ;
 *   loyalty_score ↑ selon l'activité ;
 *   risk_level HIGH si impayés ou litiges multiples ;
 *   VIP si activité élevée + risque LOW.
 */
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { CrmCustomerStatus, CrmProfileType, CrmRiskLevel } from '../enums/crm.enums';

export interface CrmAggregates {
  role: string;
  bidsCount: number;
  wonLotsCount: number;
  purchasesCount: number; // paiements réglés (status='paid')
  totalSpent: number;
  latePaymentsCount: number; // impayés = 'overdue' + 'cancelled' pour défaut de paiement
  salesCount: number;
  totalRevenueGenerated: number;
  disputesCount: number;
  avgSellerRating: number | null;
  lastActivityAt: Date | null;
}

export interface CrmComputed {
  profileType: CrmProfileType;
  customerStatus: CrmCustomerStatus;
  riskLevel: CrmRiskLevel;
  loyaltyScore: number;
  trustScore: number;
  totalBids: number;
  totalWonLots: number;
  totalPurchases: number;
  totalSpent: number;
  totalSales: number;
  totalRevenueGenerated: number;
  latePaymentsCount: number;
  disputesCount: number;
  lastActivityAt: Date | null;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Math.round(n)));
}

@Injectable()
export class CrmScoringService {
  private readonly logger = new Logger(CrmScoringService.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Fonction PURE — calcule scores/statut à partir d'agrégats. Aucun I/O. */
  computeScores(agg: CrmAggregates, now: Date = new Date()): CrmComputed {
    const hasBuy = agg.bidsCount > 0 || agg.purchasesCount > 0 || agg.wonLotsCount > 0;
    const hasSell = agg.salesCount > 0;

    // ── profile_type ──
    let profileType: CrmProfileType;
    if (hasBuy && hasSell) profileType = CrmProfileType.BOTH;
    else if (hasSell) profileType = CrmProfileType.SELLER;
    else if (hasBuy) profileType = CrmProfileType.BUYER;
    else profileType = ['seller', 'vendeur', 'vendor'].includes(agg.role)
      ? CrmProfileType.SELLER
      : CrmProfileType.BUYER;

    // ── trust_score ──
    let trust = 50;
    trust += Math.min(40, agg.purchasesCount * 4); // paiements réglés
    trust -= agg.latePaymentsCount * 15; // impayés
    trust -= agg.disputesCount * 20; // litiges
    if (agg.avgSellerRating !== null) trust += (agg.avgSellerRating - 3) * 10; // réputation vendeur
    const trustScore = clamp(trust, 0, 100);

    // ── loyalty_score (activité) ──
    const activity =
      agg.bidsCount + agg.purchasesCount * 3 + agg.salesCount * 3 + agg.wonLotsCount * 2;
    const loyaltyScore = clamp(activity * 2, 0, 100);

    // ── risk_level ──
    // Un défaut de paiement (impayé) est un signal fort : dès 1 impayé → risque ÉLEVÉ.
    let riskLevel: CrmRiskLevel;
    if (agg.latePaymentsCount >= 1 || agg.disputesCount >= 2) riskLevel = CrmRiskLevel.HIGH;
    else if (agg.disputesCount === 1 || trustScore < 40) riskLevel = CrmRiskLevel.MEDIUM;
    else riskLevel = CrmRiskLevel.LOW;

    // ── customer_status calculé (hors blacklist + hors statut manuel, gérés par le service) ──
    // Taxonomie spec : PROSPECT (aucune activité), VIP (activité élevée + risque LOW), sinon ACTIVE.
    // QUALIFICATION / SUSPENDED sont posés manuellement par un admin (non calculés).
    let customerStatus: CrmCustomerStatus;
    const noActivity = !hasBuy && !hasSell;
    if (noActivity) customerStatus = CrmCustomerStatus.PROSPECT;
    else if (loyaltyScore >= 70 && riskLevel === CrmRiskLevel.LOW) customerStatus = CrmCustomerStatus.VIP;
    else customerStatus = CrmCustomerStatus.ACTIVE;

    return {
      profileType,
      customerStatus,
      riskLevel,
      loyaltyScore,
      trustScore,
      totalBids: agg.bidsCount,
      totalWonLots: agg.wonLotsCount,
      totalPurchases: agg.purchasesCount,
      totalSpent: agg.totalSpent,
      totalSales: agg.salesCount,
      totalRevenueGenerated: agg.totalRevenueGenerated,
      latePaymentsCount: agg.latePaymentsCount,
      disputesCount: agg.disputesCount,
      lastActivityAt: agg.lastActivityAt,
    };
  }

  /**
   * Agrège, en LECTURE SEULE, l'activité métier d'un utilisateur.
   * Aucune écriture sur les tables métier ; aucune FK.
   */
  async loadAggregates(userId: string): Promise<CrmAggregates> {
    const q = async (sql: string): Promise<any> => {
      const rows = await this.dataSource.query(sql, [userId]);
      return rows?.[0] ?? {};
    };

    const role = (await q(`SELECT role FROM mazadtn.users WHERE id = $1`)).role || 'buyer';

    const buyer = await q(`
      SELECT
        (SELECT COUNT(*) FROM mazadtn.bids WHERE bidder_user_id = $1)                                   AS bids_count,
        (SELECT COUNT(*) FROM mazadtn.payments WHERE winner_user_id::text = $1::text)                   AS won_lots_count,
        (SELECT COUNT(*) FROM mazadtn.payments WHERE winner_user_id::text = $1::text AND status = 'paid')    AS purchases_count,
        (SELECT COALESCE(SUM(total_amount),0) FROM mazadtn.payments WHERE winner_user_id::text = $1::text AND status = 'paid') AS total_spent,
        -- IMPAYÉS : un défaut de paiement fait passer le paiement en 'cancelled'
        -- (note « Défaut de paiement … », cf. PaymentsService.processDefaultedPayments),
        -- il n'existe donc quasi jamais de statut 'overdue' en base. On compte les DEUX :
        -- 'overdue' (échu non traité) ET 'cancelled' pour défaut de paiement acté.
        (SELECT COUNT(*) FROM mazadtn.payments
           WHERE winner_user_id::text = $1::text
             AND (status = 'overdue'
                  OR (status = 'cancelled' AND notes ILIKE '%Défaut de paiement%')))  AS late_payments_count
    `);

    const seller = await q(`
      SELECT
        (SELECT COUNT(*) FROM mazadtn.sales WHERE created_by = $1 AND deleted_at IS NULL)               AS sales_count,
        (SELECT COALESCE(SUM(p.total_amount),0)
           FROM mazadtn.payments p
           JOIN mazadtn.lots l ON l.id::text = p.lot_id::text
          WHERE l.seller_id = $1 AND p.status = 'paid')                                                 AS total_revenue_generated,
        (SELECT AVG(rating_overall) FROM mazadtn.seller_reviews WHERE seller_id = $1)                   AS avg_seller_rating
    `);

    const activity = await q(`
      SELECT GREATEST(
        COALESCE((SELECT MAX(COALESCE(bid_time, created_at)) FROM mazadtn.bids  WHERE bidder_user_id = $1), 'epoch'::timestamptz),
        COALESCE((SELECT MAX(created_at) FROM mazadtn.payments WHERE winner_user_id::text = $1::text), 'epoch'::timestamptz),
        COALESCE((SELECT MAX(created_at) FROM mazadtn.sales    WHERE created_by = $1), 'epoch'::timestamptz)
      ) AS last_activity_at
    `);

    const num = (v: any) => (v === null || v === undefined ? 0 : Number(v));
    const lastRaw = activity.last_activity_at ? new Date(activity.last_activity_at) : null;
    const lastActivityAt =
      lastRaw && lastRaw.getTime() > new Date('1971-01-01').getTime() ? lastRaw : null;

    return {
      role: String(role).toLowerCase(),
      bidsCount: num(buyer.bids_count),
      wonLotsCount: num(buyer.won_lots_count),
      purchasesCount: num(buyer.purchases_count),
      totalSpent: num(buyer.total_spent),
      latePaymentsCount: num(buyer.late_payments_count),
      salesCount: num(seller.sales_count),
      totalRevenueGenerated: num(seller.total_revenue_generated),
      disputesCount: 0, // pas de table disputes au MVP — champ évolutif
      avgSellerRating:
        seller.avg_seller_rating === null || seller.avg_seller_rating === undefined
          ? null
          : Number(seller.avg_seller_rating),
      lastActivityAt,
    };
  }

  /** Agrège + calcule. L'appelant isole les erreurs (non bloquant). */
  async calculateCrmScores(userId: string): Promise<CrmComputed> {
    const agg = await this.loadAggregates(userId);
    return this.computeScores(agg);
  }
}
