import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { FraudAlert } from './entities/fraud-alert.entity';
import {
  FraudAlertStatus,
  FraudAlertType,
  FraudSeverity,
  FRAUD_ACTIVE_STATUSES,
} from './enums/fraud.enums';

/** Alerte candidate produite par un détecteur (avant upsert). */
interface Candidate {
  alertType: FraudAlertType;
  severity: FraudSeverity;
  dedupeKey: string;
  title: string;
  description: string;
  evidence: Record<string, any>;
  userId?: string | null;
  sellerId?: string | null;
  buyerId?: string | null;
  saleId?: string | null;
  lotId?: string | null;
  bidId?: string | null;
  paymentId?: string | null;
}

export interface ScanResult {
  createdCount: number;
  refreshedCount: number;
  byType: Record<string, number>;
  errors: string[];
  ranAt: string;
}

/**
 * F1.2D — Moteur de détection de fraude STRICTEMENT READ-ONLY.
 *
 * Il LIT les tables métier (bids, payments, users, cancellation_requests,
 * seller_reviews) et CRÉE uniquement des alertes (`fraud_alerts`). Il n'écrit
 * jamais sur le métier, ne bloque ni ne supprime rien. Idempotent : les alertes
 * sont dédupliquées par `dedupe_key` (une alerte déjà résolue/rejetée n'est pas
 * recréée tant que la condition porte la même clé).
 */
@Injectable()
export class FraudDetectionService {
  private readonly logger = new Logger(FraudDetectionService.name);

  constructor(
    @InjectRepository(FraudAlert)
    private readonly alertsRepo: Repository<FraudAlert>,
    private readonly dataSource: DataSource,
  ) {}

  /** Exécute tous les détecteurs et upsert les alertes. */
  async runScan(): Promise<ScanResult> {
    const result: ScanResult = {
      createdCount: 0,
      refreshedCount: 0,
      byType: {},
      errors: [],
      ranAt: new Date().toISOString(),
    };

    const detectors: Array<[string, () => Promise<Candidate[]>]> = [
      ['suspicious_bidding', () => this.detectSuspiciousBidding()],
      ['bid_shilling', () => this.detectBidShilling()],
      ['payment_risk', () => this.detectPaymentRisk()],
      ['buyer_risk', () => this.detectBuyerRisk()],
      ['seller_risk', () => this.detectSellerRisk()],
      ['repeated_cancellations', () => this.detectRepeatedCancellations()],
      ['multiple_accounts', () => this.detectMultipleAccounts()],
      ['abnormal_activity', () => this.detectAbnormalActivity()],
    ];

    for (const [name, fn] of detectors) {
      try {
        const candidates = await fn();
        for (const c of candidates) {
          const upserted = await this.upsert(c);
          if (upserted === 'created') result.createdCount++;
          else if (upserted === 'refreshed') result.refreshedCount++;
          result.byType[c.alertType] = (result.byType[c.alertType] || 0) + 1;
        }
      } catch (err: any) {
        this.logger.error(`Détecteur ${name} en échec: ${err?.message}`);
        result.errors.push(`${name}: ${err?.message}`);
      }
    }
    this.logger.log(
      `Scan fraude : ${result.createdCount} créées, ${result.refreshedCount} rafraîchies, ${result.errors.length} erreurs.`,
    );
    return result;
  }

  /** Insère une alerte si absente ; rafraîchit l'évidence si déjà active ; sinon ignore. */
  private async upsert(c: Candidate): Promise<'created' | 'refreshed' | 'skipped'> {
    const existing = await this.alertsRepo.findOne({ where: { dedupeKey: c.dedupeKey } });
    if (existing) {
      if (FRAUD_ACTIVE_STATUSES.includes(existing.status as FraudAlertStatus)) {
        existing.evidenceJson = c.evidence;
        existing.severity = c.severity;
        await this.alertsRepo.save(existing);
        return 'refreshed';
      }
      return 'skipped'; // résolue/rejetée → ne pas recréer
    }
    const alert = this.alertsRepo.create({
      alertType: c.alertType,
      severity: c.severity,
      status: FraudAlertStatus.OPEN,
      source: 'engine',
      dedupeKey: c.dedupeKey,
      title: c.title,
      description: c.description,
      evidenceJson: c.evidence,
      userId: c.userId ?? null,
      sellerId: c.sellerId ?? null,
      buyerId: c.buyerId ?? null,
      saleId: c.saleId ?? null,
      lotId: c.lotId ?? null,
      bidId: c.bidId ?? null,
      paymentId: c.paymentId ?? null,
    });
    await this.alertsRepo.save(alert);
    return 'created';
  }

  // ───────────────────────── Détecteurs (READ-ONLY) ─────────────────────────

  /** Rafales d'enchères : ≥10 enchères d'un même compte sur un même lot en < 2 min. */
  private async detectSuspiciousBidding(): Promise<Candidate[]> {
    const rows = await this.dataSource.query(`
      SELECT lot_id, bidder_user_id, COUNT(*) AS c,
             EXTRACT(EPOCH FROM (MAX(created_at) - MIN(created_at))) AS span_s
      FROM mazadtn.bids
      WHERE created_at > now() - interval '30 days'
      GROUP BY lot_id, bidder_user_id
      HAVING COUNT(*) >= 10
         AND EXTRACT(EPOCH FROM (MAX(created_at) - MIN(created_at))) < 120
      LIMIT 200
    `);
    return rows.map((r: any) => ({
      alertType: FraudAlertType.SUSPICIOUS_BIDDING,
      severity: FraudSeverity.HIGH,
      dedupeKey: `suspicious_bidding:${r.lot_id}:${r.bidder_user_id}`,
      title: 'Rafale d’enchères suspecte',
      description: `${r.c} enchères en ${Math.round(r.span_s)} s sur un même lot par un même compte.`,
      evidence: { bidCount: Number(r.c), spanSeconds: Math.round(Number(r.span_s)) },
      userId: r.bidder_user_id,
      buyerId: r.bidder_user_id,
      lotId: r.lot_id,
    }));
  }

  /** Shilling : un lot dont 2 seuls comptes échangent ≥20 enchères (ping-pong). */
  private async detectBidShilling(): Promise<Candidate[]> {
    const rows = await this.dataSource.query(`
      SELECT lot_id, COUNT(*) AS c, COUNT(DISTINCT bidder_user_id) AS d
      FROM mazadtn.bids
      WHERE created_at > now() - interval '90 days'
      GROUP BY lot_id
      HAVING COUNT(DISTINCT bidder_user_id) = 2 AND COUNT(*) >= 20
      LIMIT 200
    `);
    return rows.map((r: any) => ({
      alertType: FraudAlertType.BID_SHILLING,
      severity: FraudSeverity.MEDIUM,
      dedupeKey: `bid_shilling:${r.lot_id}`,
      title: 'Possible collusion d’enchères (shilling)',
      description: `${r.c} enchères échangées entre seulement 2 comptes sur un même lot.`,
      evidence: { bidCount: Number(r.c), distinctBidders: Number(r.d) },
      lotId: r.lot_id,
    }));
  }

  /** Paiement à risque : un paiement gagnant en retard (overdue). */
  private async detectPaymentRisk(): Promise<Candidate[]> {
    const rows = await this.dataSource.query(`
      SELECT id, lot_id, winner_user_id, adjudication_price, relance_count
      FROM mazadtn.payments
      WHERE status = 'overdue'
      LIMIT 500
    `);
    return rows.map((r: any) => ({
      alertType: FraudAlertType.PAYMENT_RISK,
      severity: Number(r.relance_count) >= 2 ? FraudSeverity.HIGH : FraudSeverity.MEDIUM,
      dedupeKey: `payment_risk:${r.id}`,
      title: 'Paiement gagnant en retard',
      description: `Paiement en retard (${r.relance_count} relance(s)) — montant ${r.adjudication_price}.`,
      evidence: { adjudicationPrice: r.adjudication_price, relanceCount: Number(r.relance_count) },
      userId: r.winner_user_id,
      buyerId: r.winner_user_id,
      lotId: r.lot_id,
      paymentId: r.id,
    }));
  }

  /** Acheteur à risque : ≥2 paiements en retard. */
  private async detectBuyerRisk(): Promise<Candidate[]> {
    const rows = await this.dataSource.query(`
      SELECT winner_user_id, COUNT(*) AS c
      FROM mazadtn.payments
      WHERE status = 'overdue' AND winner_user_id IS NOT NULL
      GROUP BY winner_user_id
      HAVING COUNT(*) >= 2
      LIMIT 200
    `);
    return rows.map((r: any) => ({
      alertType: FraudAlertType.BUYER_RISK,
      severity: FraudSeverity.HIGH,
      dedupeKey: `buyer_risk:${r.winner_user_id}`,
      title: 'Acheteur à risque (impayés répétés)',
      description: `${r.c} paiements en retard pour ce compte acheteur.`,
      evidence: { overduePayments: Number(r.c) },
      userId: r.winner_user_id,
      buyerId: r.winner_user_id,
    }));
  }

  /** Vendeur à risque : note moyenne < 2.5 sur ≥3 avis visibles. */
  private async detectSellerRisk(): Promise<Candidate[]> {
    const rows = await this.dataSource.query(`
      SELECT seller_id, AVG(rating_overall) AS avg_rating, COUNT(*) AS n
      FROM mazadtn.seller_reviews
      WHERE is_visible = true
      GROUP BY seller_id
      HAVING COUNT(*) >= 3 AND AVG(rating_overall) < 2.5
      LIMIT 200
    `);
    return rows.map((r: any) => ({
      alertType: FraudAlertType.SELLER_RISK,
      severity: Number(r.avg_rating) < 2 ? FraudSeverity.HIGH : FraudSeverity.MEDIUM,
      dedupeKey: `seller_risk:${r.seller_id}`,
      title: 'Vendeur à risque (réputation basse)',
      description: `Note moyenne ${Number(r.avg_rating).toFixed(2)}/5 sur ${r.n} avis.`,
      evidence: { avgRating: Number(Number(r.avg_rating).toFixed(2)), reviewCount: Number(r.n) },
      userId: r.seller_id,
      sellerId: r.seller_id,
    }));
  }

  /** Annulations répétées : ≥3 demandes d'annulation par un même compte en 90 j. */
  private async detectRepeatedCancellations(): Promise<Candidate[]> {
    const rows = await this.dataSource.query(`
      SELECT requested_by_user_id, COUNT(*) AS c
      FROM mazadtn.cancellation_requests
      WHERE created_at > now() - interval '90 days' AND requested_by_user_id IS NOT NULL
      GROUP BY requested_by_user_id
      HAVING COUNT(*) >= 3
      LIMIT 200
    `);
    return rows.map((r: any) => ({
      alertType: FraudAlertType.REPEATED_CANCELLATIONS,
      severity: FraudSeverity.MEDIUM,
      dedupeKey: `repeated_cancellations:${r.requested_by_user_id}`,
      title: 'Annulations répétées',
      description: `${r.c} demandes d'annulation par ce compte sur 90 jours.`,
      evidence: { cancellationCount: Number(r.c) },
      userId: r.requested_by_user_id,
    }));
  }

  /** Comptes multiples : même téléphone partagé par ≥2 comptes. */
  private async detectMultipleAccounts(): Promise<Candidate[]> {
    const rows = await this.dataSource.query(`
      SELECT phone_norm, COUNT(*) AS c, array_agg(id::text) AS ids
      FROM (
        SELECT id, NULLIF(regexp_replace(COALESCE(phone, phone_mobile, ''), '[^0-9]', '', 'g'), '') AS phone_norm
        FROM mazadtn.users
      ) t
      WHERE phone_norm IS NOT NULL AND length(phone_norm) >= 6
      GROUP BY phone_norm
      HAVING COUNT(*) >= 2
      LIMIT 200
    `);
    return rows.map((r: any) => ({
      alertType: FraudAlertType.MULTIPLE_ACCOUNTS,
      severity: FraudSeverity.HIGH,
      dedupeKey: `multiple_accounts:phone:${r.phone_norm}`,
      title: 'Comptes multiples (téléphone partagé)',
      description: `${r.c} comptes partagent le même numéro de téléphone.`,
      evidence: { sharedPhoneDigits: r.phone_norm, accountCount: Number(r.c), userIds: r.ids },
      userId: Array.isArray(r.ids) && r.ids.length ? r.ids[0] : null,
    }));
  }

  /** Activité anormale : compte créé il y a < 7 j avec ≥30 enchères. */
  private async detectAbnormalActivity(): Promise<Candidate[]> {
    const rows = await this.dataSource.query(`
      SELECT u.id, COUNT(b.id) AS c
      FROM mazadtn.users u
      JOIN mazadtn.bids b ON b.bidder_user_id = u.id
      WHERE u.created_at > now() - interval '7 days'
      GROUP BY u.id
      HAVING COUNT(b.id) >= 30
      LIMIT 200
    `);
    return rows.map((r: any) => ({
      alertType: FraudAlertType.ABNORMAL_ACTIVITY,
      severity: FraudSeverity.MEDIUM,
      dedupeKey: `abnormal_activity:${r.id}`,
      title: 'Activité anormale (compte récent très actif)',
      description: `${r.c} enchères par un compte créé il y a moins de 7 jours.`,
      evidence: { bidCount: Number(r.c) },
      userId: r.id,
      buyerId: r.id,
    }));
  }
}
