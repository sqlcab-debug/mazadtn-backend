import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Bid } from './entities/bid.entity';
import { Lot } from '../lots/entities/lot.entity';
import { ActivityLogsService } from '../activity-logs/activity-logs.service';
import { EmailService } from '../email/email.service';
import { BidsGateway } from './bids.gateway';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { emitGrowth } from '../../common/growth-events';

import { resolveKycRequired, kycBlocksBid } from '../../common/kyc.util';
import { isReserveMet } from '../../common/reserve.util';
import { resolveProxyBid } from './proxy-bid.util';

function toNumber(value: any): number {
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

@Injectable()
export class BidsService {
  constructor(
    @InjectRepository(Bid)
    private readonly bidsRepository: Repository<Bid>,
    @InjectRepository(Lot)
    private readonly lotsRepository: Repository<Lot>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly activityLogsService: ActivityLogsService,
    private readonly emailService: EmailService,
    private readonly bidsGateway: BidsGateway,
    private readonly eventEmitter: EventEmitter2, // G1.0 — bus neutre Growth (fire-and-forget)
  ) {}

  async findAll(): Promise<any[]> {
    const bids = await this.bidsRepository.find({
      order: { bidTime: 'DESC', createdAt: 'DESC' },
      take: 1000,
    });

    return bids.map((bid: Bid) => ({
      id: bid.id,
      lotId: bid.lotId,
      bidderUserId: bid.bidderUserId,
      amount: bid.amount,
      status: bid.status,
      userEmail: bid.userEmail || '',
      userName: bid.userName || '',
      bidTime: bid.bidTime,
      createdAt: bid.createdAt,
      isProxy: bid.isProxy,
    }));
  }

  async findByLot(lotId: string): Promise<any[]> {
    const bids = await this.bidsRepository.find({
      where: { lotId } as any,
      order: { bidTime: 'DESC', createdAt: 'DESC' },
    });

    return bids.map((bid: Bid) => ({
      id: bid.id,
      bidderUserId: bid.bidderUserId,
      amount: bid.amount,
      status: bid.status,
      userEmail: bid.userEmail || '',
      userName: bid.userName || '',
      bidTime: bid.bidTime,
      isProxy: bid.isProxy,
      maxProxyAmount: bid.maxProxyAmount,
    }));
  }

  /**
   * Admin : réinitialise les enchères d'un lot (outil de nettoyage de données
   * de test). Supprime toutes les enchères du lot et remet le lot au prix de
   * départ (current_price = starting_price, bid_count = 0). Réservé admin.
   */
  async resetLotBids(lotId: string): Promise<{ deletedBids: number; lotReset: boolean }> {
    const id = String(lotId || '').trim();
    if (!id) return { deletedBids: 0, lotReset: false };
    const del: any = await this.dataSource.query(
      `DELETE FROM mazadtn.bids WHERE lot_id = $1 RETURNING id`,
      [id],
    );
    const delRows: any[] = Array.isArray(del?.[0]) ? del[0] : (Array.isArray(del) ? del : []);
    const upd: any = await this.dataSource.query(
      `UPDATE mazadtn.lots
         SET current_price = starting_price, bid_count = 0, updated_at = NOW()
       WHERE id = $1
       RETURNING id`,
      [id],
    );
    const updRows: any[] = Array.isArray(upd?.[0]) ? upd[0] : (Array.isArray(upd) ? upd : []);
    return { deletedBids: delRows.length, lotReset: updRows.length > 0 };
  }

  async create(data: any, actor?: any): Promise<any> {
    const lotId = String(data?.lotId || '').trim();
    if (!lotId) {
      throw new BadRequestException('Le lot est obligatoire');
    }

    const amount = toNumber(data?.amount);
    if (!amount || amount <= 0) {
      throw new BadRequestException('Le montant de l’enchère est invalide');
    }

    const actorUserId =
      actor?.sub ||
      actor?.id ||
      actor?.userId ||
      '';

    const actorEmail =
      actor?.email ||
      actor?.userEmail ||
      '';

    const actorName =
      actor?.full_name ||
      actor?.fullName ||
      actor?.name ||
      actor?.userName ||
      '';

    if (!actorUserId) {
      throw new BadRequestException('Utilisateur enchérisseur introuvable');
    }

    if (!actorEmail) {
      throw new BadRequestException('Utilisateur enchérisseur sans email');
    }

    const txResult = await this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const lotRepo = manager.getRepository(Lot);
      const bidRepo = manager.getRepository(Bid);

      const lot = await lotRepo
        .createQueryBuilder('lot')
        .setLock('pessimistic_write')
        .where('lot.id = :id', { id: lotId })
        .getOne();

      if (!lot) {
        throw new NotFoundException('Lot introuvable');
      }

      // Prevent seller from bidding on their own lots
      if (lot.sellerId) {
        const sellerRows = await manager.query(
          `SELECT id FROM mazadtn.sellers WHERE id = $1 AND user_id = $2 LIMIT 1`,
          [lot.sellerId, actorUserId],
        );
        if (sellerRows?.length > 0) {
          throw new ForbiddenException('Un vendeur ne peut pas enchérir sur ses propres lots.');
        }
      }

      // ── Vérification d'inscription à la vente ─────────────────────────────
      // Avant toute validation de prix, on s'assure que l'acheteur est inscrit
      // et approuvé pour la vente parente de ce lot.
      if (lot.saleId) {
        const regRows = await manager.query(
          `SELECT status FROM mazadtn.sale_registrations
           WHERE sale_id = $1 AND buyer_user_id = $2 LIMIT 1`,
          [lot.saleId, actorUserId],
        );

        if (!regRows?.length) {
          throw new ForbiddenException(
            "Vous n'êtes pas inscrit à cette vente. Rendez-vous sur la page de la vente pour vous inscrire avant de pouvoir enchérir.",
          );
        }

        const regStatus = regRows[0].status;
        if (regStatus !== 'approved') {
          if (regStatus === 'pending_payment') {
            throw new ForbiddenException(
              'Votre inscription est en attente de paiement de la caution. Réglez la caution pour débloquer vos enchères.',
            );
          }
          throw new ForbiddenException(
            `Votre inscription à cette vente ne vous autorise pas à enchérir (statut : ${regStatus}).`,
          );
        }
      }
      // ──────────────────────────────────────────────────────────────────────

      // ── KYC : pièce d'identité validée requise (cascade vente → global) ──
      // Résolution : S.kyc_mode (required/not_required) sinon global
      // `kyc.required_for_bidding`. Voir docs/business-rules/RG-kyc-encherir.md.
      // Admins exemptés. Barrière SERVEUR (le contrôle frontend est contournable).
      const actorRole = String(actor?.role || '').toLowerCase();
      const isAdminActor = actorRole === 'admin' || actorRole === 'super_admin';

      // ── Téléphone requis pour ENCHÉRIR (règle métier) ──
      // Le numéro n'est pas exigé à l'inscription ; il l'est ici, au 1ᵉʳ acte
      // d'enchère. Barrière SERVEUR (le contrôle frontend est contournable).
      // Admins exemptés (cohérent avec le gate KYC).
      if (!isAdminActor) {
        const phoneRows = await manager.query(
          `SELECT NULLIF(TRIM(COALESCE(phone, phone_mobile, '')), '') AS phone
             FROM mazadtn.users WHERE id = $1 LIMIT 1`,
          [actorUserId],
        );
        const hasPhone = !!phoneRows?.[0]?.phone;
        if (!hasPhone) {
          throw new BadRequestException(
            'Veuillez renseigner votre numéro de téléphone dans votre profil pour pouvoir enchérir.',
          );
        }
      }

      if (!isAdminActor) {
        const kycSettings = await manager.query(
          `SELECT value FROM mazadtn.app_settings
            WHERE key = 'kyc.required_for_bidding' LIMIT 1`,
        );
        const globalKyc = kycSettings?.[0]?.value === 'true';
        let saleKycMode: string | null = null;
        if (lot.saleId) {
          const saleRows = await manager.query(
            `SELECT kyc_mode FROM mazadtn.sales WHERE id = $1 LIMIT 1`,
            [lot.saleId],
          );
          saleKycMode = saleRows?.[0]?.kyc_mode ?? null;
        }
        const kycRequired = resolveKycRequired({ globalKyc, saleKycMode });
        let hasValidatedId = true;
        if (kycRequired) {
          const idRows = await manager.query(
            `SELECT 1 FROM mazadtn.seller_documents
              WHERE user_id = $1
                AND type = ANY(ARRAY['identity','passport'])
                AND status = 'validated'
              LIMIT 1`,
            [actorUserId],
          );
          hasValidatedId = (idRows?.length ?? 0) > 0;
        }
        if (kycBlocksBid({ kycRequired, isAdmin: false, hasValidatedId })) {
          throw new ForbiddenException(
            "Vous devez ajouter une pièce d'identité validée par notre équipe avant de pouvoir enchérir. Déposez-la dans votre espace personnel, rubrique « Mes documents ».",
          );
        }
      }
      // ──────────────────────────────────────────────────────────────────────

      const lotStatus = String(lot.status || '').toLowerCase();

      // [Cancellation workflow] — messages spécifiques pour les statuts de gel
      // Message clair pour ne pas exposer le bug "lot doit être actif" générique.
      if (['frozen', 'cancellation_pending', 'cancelled', 'legal_dispute_required'].includes(lotStatus)) {
        throw new BadRequestException(
          'Cette vente ou ce lot est en cours d\'annulation. Les enchères sont suspendues.',
        );
      }

      if (lotStatus !== 'active') {
        throw new BadRequestException('Le lot doit être actif pour recevoir des enchères');
      }

      // [Cancellation workflow] — vérification cascade côté vente parente
      if (lot.saleId) {
        const saleStatusRow = await this.dataSource.query(
          `SELECT status FROM mazadtn.sales WHERE id = $1 LIMIT 1`,
          [lot.saleId],
        );
        const saleStatus = String(saleStatusRow?.[0]?.status || '').toLowerCase();
        if (['frozen', 'cancellation_pending', 'cancelled', 'legal_dispute_required'].includes(saleStatus)) {
          throw new BadRequestException(
            'Cette vente est en cours d\'annulation. Les enchères sont suspendues.',
          );
        }
      }

      // Règle : si la date de début est dans le futur, les enchères ne sont pas encore ouvertes
      if (lot.startsAt) {
        const now = new Date();
        const startsAt = new Date(lot.startsAt);
        if (now < startsAt) {
          throw new BadRequestException(
            `Les enchères ouvrent le ${startsAt.toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`,
          );
        }
      }

      if (lot.endsAt) {
        const now = new Date();
        const endsAt = new Date(lot.endsAt);
        if (now > endsAt) {
          throw new BadRequestException('La vente de ce lot est terminée');
        }
      }

      const bidCount = Number(lot.bidCount || 0);
      const hasNoBids = bidCount === 0;
      const startingPrice = toNumber(lot.startingPrice || 0);
      const currentPrice = toNumber(lot.currentPrice || lot.startingPrice || 0);
      const bidIncrement = toNumber(lot.bidIncrementAmount || 0);

      if (hasNoBids) {
        // First bid: must be at least the starting price
        if (amount < startingPrice) {
          throw new BadRequestException(
            `La première enchère doit être au moins égale au prix de départ : ${startingPrice} TND`,
          );
        }
      } else {
        // Subsequent bids: must exceed current price and respect increment
        const minimumRequired = currentPrice + bidIncrement;
        if (amount <= currentPrice) {
          throw new BadRequestException(
            `L’enchère doit être supérieure au prix actuel (${currentPrice} TND)`,
          );
        }
        if (bidIncrement > 0 && amount < minimumRequired) {
          throw new BadRequestException(
            `L’enchère doit être au minimum de ${minimumRequired} TND`,
          );
        }
      }

      const existingWinning = await bidRepo.findOne({
        where: {
          lotId: lot.id,
          status: 'winning',
        } as any,
        order: {
          bidTime: 'DESC',
          createdAt: 'DESC',
        },
      });

      if (
        existingWinning &&
        String(existingWinning.bidderUserId || '') === String(actorUserId)
      ) {
        throw new BadRequestException('Vous êtes déjà le meilleur enchérisseur sur ce lot');
      }

      // ── MOTEUR D'ENCHÈRE AUTOMATIQUE (proxy) ───────────────────────────────
      // Une enchère MANUELLE reste posée au montant saisi. Une enchère PROXY
      // (isProxy + maxProxyAmount) ne mise que le minimum nécessaire et fait
      // contre-enchérir automatiquement le meneur en place jusqu'à son plafond.
      const isProxyBid = !!data?.isProxy;
      const incomingMaxNum =
        data?.maxProxyAmount != null && data?.maxProxyAmount !== ''
          ? toNumber(data.maxProxyAmount)
          : null;

      const resolution = resolveProxyBid({
        hasNoBids,
        startingPrice,
        currentPrice,
        increment: bidIncrement,
        incumbent: existingWinning
          ? {
              bidderId: String(existingWinning.bidderUserId || ''),
              max: toNumber(existingWinning.maxProxyAmount ?? existingWinning.amount),
            }
          : null,
        incoming: {
          bidderId: String(actorUserId),
          isProxy: isProxyBid,
          amount,
          max: incomingMaxNum,
        },
      });

      // Enchère de l'arrivant (montant + statut décidés par le moteur)
      const bid = bidRepo.create({
        lotId: lot.id,
        bidderUserId: String(actorUserId),
        amount: String(resolution.incomingAmount),
        userEmail: String(actorEmail),
        userName: String(actorName || ''),
        isProxy: isProxyBid,
        maxProxyAmount:
          resolution.incomingMax != null ? String(resolution.incomingMax) : null,
        status: resolution.incomingStatus,
        bidTime: new Date(),
      });

      const savedBid: Bid = await bidRepo.save(bid);

      // Contre-enchère automatique du meneur (proxy défendu)
      let counterBid: Bid | null = null;
      if (resolution.counter && existingWinning) {
        existingWinning.status = 'outbid';
        await bidRepo.save(existingWinning);
        counterBid = await bidRepo.save(
          bidRepo.create({
            lotId: lot.id,
            bidderUserId: resolution.counter.bidderId,
            amount: String(resolution.counter.amount),
            userEmail: existingWinning.userEmail,
            userName: existingWinning.userName || existingWinning.userEmail || '',
            isProxy: true,
            maxProxyAmount: String(resolution.counter.max),
            status: 'winning',
            bidTime: new Date(),
          }),
        );
      } else if (existingWinning) {
        // Sans contre-enchère : le meneur ne perd sa place QUE si l'arrivant l'emporte.
        const incumbentStillLeads =
          resolution.finalWinnerBidderId === String(existingWinning.bidderUserId || '');
        if (!incumbentStillLeads) {
          existingWinning.status = 'outbid';
          await bidRepo.save(existingWinning);
        }
      }

      const winnerIsActor = resolution.finalWinnerBidderId === String(actorUserId);

      lot.currentPrice = String(resolution.finalPrice);
      lot.bidCount = Number(lot.bidCount || 0) + (counterBid ? 2 : 1);

      await lotRepo.save(lot);

      // ── Anti-sniping: extend endsAt if bid placed within autoExtendMinutes of close ──
      let newEndsAt: Date | null = null;
      const extMinutes = lot.autoExtendMinutes;
      if (extMinutes && lot.endsAt) {
        const nowMs = Date.now();
        const endsAtMs = new Date(lot.endsAt).getTime();
        const minutesLeft = (endsAtMs - nowMs) / 60000;
        if (minutesLeft >= 0 && minutesLeft <= extMinutes) {
          // Extend by autoExtendMinutes from NOW (not from original close time)
          newEndsAt = new Date(nowMs + extMinutes * 60000);
          lot.endsAt = newEndsAt;
          await lotRepo.save(lot);
        }
      }
      // ───────────────────────────────────────────────────────────────────────────

      const result = {
        success: true,
        bidId: savedBid.id,
        lotId: lot.id,
        bidderUserId: savedBid.bidderUserId,
        currentPrice: lot.currentPrice,          // = prix final résolu
        bidCount: lot.bidCount,
        amount: String(resolution.finalPrice),   // prix meneur (pour l'UI temps réel)
        userEmail: savedBid.userEmail,
        userName: savedBid.userName,
        bidTime: savedBid.bidTime,
        newEndsAt: newEndsAt ? newEndsAt.toISOString() : null,
        // Info proxy pour le retour API
        proxyOutcome: {
          isProxy: isProxyBid,
          youLead: winnerIsActor,
          finalPrice: resolution.finalPrice,
          autoCounter: !!counterBid,
        },
      };

      // AUDIT: log bid placement outside of the transaction (fire-and-forget)
      this.activityLogsService.create({
        action: 'BID_PLACED',
        entity: 'Bid',
        entityId: savedBid.id,
        userEmail: actorEmail,
        userName: actorName,
        details: `Enchère ${isProxyBid ? `automatique (max ${incomingMaxNum} TND)` : `de ${amount} TND`} sur lot ${lot.id} (${lot.title || lot.id}) — prix ${resolution.finalPrice} TND, ${winnerIsActor ? 'en tête' : 'dépassé'}`,
        metadata: {
          lotId: lot.id,
          bidId: savedBid.id,
          amount: resolution.incomingAmount,
          isProxy: isProxyBid,
          maxProxyAmount: incomingMaxNum,
          bidderUserId: actorUserId,
          previousPrice: currentPrice,
          newPrice: resolution.finalPrice,
          autoCounter: !!counterBid,
          youLead: winnerIsActor,
        },
      }).catch(() => {}); // Never let audit failure block the bid

      const lotTitle = lot.title || `Lot ${lot.id.slice(0, 8)}`;

      // Gagnant final (à notifier « meilleur enchérisseur ») + enchérisseur dépassé.
      const finalWinner = winnerIsActor
        ? { email: actorEmail, name: actorName || actorEmail }
        : {
            email: existingWinning?.userEmail || '',
            name: existingWinning?.userName || existingWinning?.userEmail || '',
          };

      let outbidInfo: { email: string; name: string; bidderUserId: string } | null = null;
      if (resolution.outbidBidderId) {
        if (resolution.outbidBidderId === String(actorUserId)) {
          outbidInfo = { email: actorEmail, name: actorName || actorEmail, bidderUserId: String(actorUserId) };
        } else if (
          existingWinning &&
          resolution.outbidBidderId === String(existingWinning.bidderUserId || '')
        ) {
          outbidInfo = {
            email: existingWinning.userEmail || '',
            name: existingWinning.userName || existingWinning.userEmail || '',
            bidderUserId: String(existingWinning.bidderUserId || ''),
          };
        }
      }

      return {
        bid: result,
        emailData: {
          newBidder: finalWinner.email ? {
            buyerEmail: finalWinner.email,
            buyerName: finalWinner.name,
            lotTitle,
            lotId: lot.id,
            amount: resolution.finalPrice,
            isFirstBid: hasNoBids && winnerIsActor,
            // En tête mais sous le prix de réserve → mention honnête (jamais le montant de réserve).
            reserveNotMet: !isReserveMet(lot.currentPrice, lot.reservePrice),
          } : null,
          outbid: outbidInfo?.email ? {
            email: outbidInfo.email,
            name: outbidInfo.name,
            bidderUserId: outbidInfo.bidderUserId,
            lotTitle,
            lotId: lot.id,
            amount: resolution.finalPrice,
          } : null,
          winnerName: finalWinner.name,
        },
      };
    });

    // ── Fire-and-forget bid email notifications (after transaction commit) ───
    // 1. Notify the FINAL highest bidder (peut être le meneur défendu par son proxy)
    if (txResult.emailData.newBidder) {
      this.emailService.sendHighestBidderNotification(txResult.emailData.newBidder)
        .catch(() => {});
    }

    // 2. Notify outbid bidder (if any): "You have been outbid"
    if (txResult.emailData.outbid) {
      this.emailService.sendOutbidNotification({
        buyerEmail:   txResult.emailData.outbid.email,
        buyerName:    txResult.emailData.outbid.name,
        lotTitle:     txResult.emailData.outbid.lotTitle,
        lotId:        txResult.emailData.outbid.lotId,
        currentPrice: txResult.emailData.outbid.amount,
        outbidBy:     txResult.emailData.winnerName || 'un autre enchérisseur',
      }).catch(() => {});
    }

    // ── 3. Broadcast real-time bid events to all clients watching this lot ────
    // Fire-and-forget: WebSocket failures must never block the HTTP response
    try {
      // bid_created → refreshes the bid history counter + latest bid display
      // NOTE: use 'id' (not 'bidId') so the frontend deduplication check works correctly
      this.bidsGateway.emitBidCreated(txResult.bid.lotId, {
        id:       txResult.bid.bidId,
        amount:   Number(txResult.bid.amount),
        bidCount: txResult.bid.bidCount,
        bidTime:  txResult.bid.bidTime,
      });

      // lot_updated → refreshes currentPrice + bidCount + endsAt (anti-snipe)
      this.bidsGateway.emitLotUpdated(txResult.bid.lotId, {
        lotId:                 txResult.bid.lotId,
        currentPrice:          Number(txResult.bid.currentPrice),
        bidCount:              txResult.bid.bidCount,
        endsAt:                txResult.bid.newEndsAt || null,
        // antiSnipingExtended flag → frontend shows "Fin d'enchère prolongée" message
        antiSnipingExtended:   !!txResult.bid.newEndsAt,
      });
    } catch (_) {
      // Never let WebSocket failures propagate
    }
    // ─────────────────────────────────────────────────────────────────────────

    // ── G1.0 — Événements Growth (SHADOW, fire-and-forget, après commit) ──
    emitGrowth(this.eventEmitter, 'bid.placed', {
      lotId: txResult.bid.lotId,
      bidId: txResult.bid.bidId,
      amount: Number(txResult.bid.amount),
      bidderUserId: txResult.bid.bidderUserId,
    }, txResult.bid.bidderUserId);
    if (txResult.emailData.outbid?.bidderUserId) {
      emitGrowth(this.eventEmitter, 'bid.outbid', {
        lotId: txResult.emailData.outbid.lotId,
        previousBidderUserId: txResult.emailData.outbid.bidderUserId,
        newAmount: Number(txResult.emailData.outbid.amount),
      }, txResult.emailData.outbid.bidderUserId);
    }

    return txResult.bid;
  }

  async findMyBids(userId: string): Promise<any[]> {
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!userId || !UUID_RE.test(userId)) return [];

    const rows = await this.dataSource.query(
      `
      SELECT
        b.id,
        b.lot_id,
        b.amount,
        b.status,
        b.bid_time,
        b.created_at,
        b.is_proxy,
        l.title        AS lot_title,
        l.image_url    AS lot_image_url,
        l.status       AS lot_status,
        l.ends_at      AS lot_ends_at,
        l.current_price AS lot_current_price,
        l.reference    AS lot_reference
      FROM mazadtn.bids b
      LEFT JOIN mazadtn.lots l ON l.id = b.lot_id
      WHERE b.bidder_user_id = $1
      ORDER BY b.bid_time DESC, b.created_at DESC
      LIMIT 200
      `,
      [userId],
    );

    return rows.map((r: any) => ({
      id: r.id,
      lotId: r.lot_id,
      amount: r.amount,
      status: r.status,
      bidTime: r.bid_time,
      createdAt: r.created_at,
      isProxy: r.is_proxy,
      lotTitle: r.lot_title || '',
      lotImageUrl: r.lot_image_url || '',
      lotStatus: r.lot_status || '',
      lotEndsAt: r.lot_ends_at || null,
      lotCurrentPrice: r.lot_current_price || '0',
      lotReference: r.lot_reference || '',
    }));
  }
}
