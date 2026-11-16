import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DeepPartial, Repository, DataSource, EntityManager } from 'typeorm';
import { Payment, PaymentStatus } from './entities/payment.entity';
import { Lot } from '../lots/entities/lot.entity';
import { Bid } from '../bids/entities/bid.entity';
import { EmailService } from '../email/email.service';
import { CommissionEngineService } from '../pricing/commission-engine.service';
import { FinancialSettlementService, type OfficialSettlementOpts } from '../financial-settlement/financial-settlement.service';
import { BankingConfigurationService } from '../banking-configuration/banking-configuration.service';
import type { CommissionRuleSource } from '../financial-settlement/commission-decision';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { emitGrowth } from '../../common/growth-events';
import { isReserveMet } from '../../common/reserve.util';
import { addBusinessDays, PAYMENT_DEADLINE_BUSINESS_DAYS } from '../../common/business-days.util';
import { buildBuyerAvisHtml, buildAvisQrDataUri, buildBuyerInvoiceHtml, buildBuyerInvoiceQrDataUri, type AvisBanking, type BuyerInvoiceGroup, type BuyerCompany } from '../../common/buyer-avis.template';
import { isRelanceDue, isPaymentDefaulted, canAutoSuspendRole, RELANCE_OFFSETS_DAYS, PAYMENT_DEFAULT_GRACE_DAYS } from '../../common/dunning.util';
import { randomInt } from 'crypto';

/** Code de retrait : 6 caractères non ambigus (sans 0/O/1/I/L). Remis à l'acheteur au paiement. */
export function generatePickupCode(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i += 1) out += alphabet[randomInt(alphabet.length)];
  return out;
}

/**
 * F0.8J — invoice_number GLOBALEMENT unique.
 *
 * Bug corrigé (« duplicate invoice_number ») : l'ancien schéma
 * `INV-{year}-{lotNumber}` s'appuyait sur le numéro de lot SÉQUENTIEL PAR VENTE
 * (1, 2, 3…). Deux lots « n°1 » de deux ventes différentes produisaient le MÊME
 * invoice_number → violation de la contrainte d'unicité (UQ) → échec de création
 * du paiement.
 *
 * Correctif : on dérive l'invoice_number de l'UUID du lot (unique par
 * construction ; un seul paiement par lot — idempotence garantie par
 * `createFromLot`). Déterministe (même lot → même numéro), unique même sous
 * concurrence / multi-vente / multi-lot. Le numéro de lot lisible est conservé
 * en préfixe quand il existe.
 */
export function buildInvoiceNumber(lot: any): string {
  const year = new Date().getFullYear();
  // F0.8J — UUID COMPLET du lot (hex) : garantit l'unicité GLOBALE inter-ventes de ce
  // numéro de facture de REPLI (filet de sécurité ; colonne invoice_number UNIQUE).
  // La référence COURTE destinée au virement est gérée séparément (AP-/PRO- côté
  // acquittement, basées sur payment.id/userId) — ne pas tronquer ici.
  const lotIdHex = String(lot?.id ?? '').replace(/-/g, '').toUpperCase();
  const lotNumber = lot?.lot_number ?? lot?.lotNumber ?? null;
  const readable =
    lotNumber != null && String(lotNumber).trim() !== '' ? `${lotNumber}-` : '';
  return `INV-${year}-${readable}${lotIdHex}`;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @InjectRepository(Payment)
    private readonly paymentsRepo: Repository<Payment>,
    @InjectRepository(Lot)
    private readonly lotsRepo: Repository<Lot>,
    @InjectRepository(Bid)
    private readonly bidsRepo: Repository<Bid>,
    private readonly emailService: EmailService,
    // PALIER 2.8 — DataSource pour la clôture financière ATOMIQUE (transaction unique).
    private readonly dataSource: DataSource,
    // Sprint A — moteur de commissions V2 (optionnel, gaté COMMISSION_ENGINE_V2_ENABLED)
    @Optional()
    private readonly commissionEngine?: CommissionEngineService,
    // Sprint F0 — Financial Settlement Engine (optionnel, gaté FINANCIAL_SETTLEMENT_ENGINE_ENABLED)
    @Optional()
    private readonly financialSettlement?: FinancialSettlementService,
    // G1.0 — bus neutre Growth (fire-and-forget, optionnel)
    @Optional()
    private readonly eventEmitter?: EventEmitter2,
    // Banking Configuration Center — snapshot bancaire (optionnel, gaté BANKING_CONFIG_CENTER_ENABLED)
    @Optional()
    private readonly bankingConfig?: BankingConfigurationService,
  ) {}

  // ── Sync lots adjugés → payments ─────────────────────────────────────────

  /**
   * Parcourt tous les lots "sold" et crée un enregistrement payment
   * s'il n'en existe pas déjà un. Retourne le nombre de nouvelles entrées.
   */
  async syncFromSoldLots(): Promise<{ created: number; skipped: number; failed: number }> {
    const soldLots = await this.lotsRepo.find({ where: { status: 'sold' } });
    let created = 0;
    let skipped = 0;
    let failed = 0;

    for (const lot of soldLots) {
      // Isolation par lot : un lot en échec (ex. violation de contrainte) ne doit
      // JAMAIS interrompre le balayage — sinon les lots suivants (ex. un lot adjugé
      // hors clôture de vente) ne seraient jamais réconciliés.
      try {
        const existing = await this.paymentsRepo.findOne({ where: { lotId: lot.id } });
        if (existing) { skipped++; continue; }

        // Garde prix de réserve : ne pas créer de paiement pour un lot sous la
        // réserve (cohérent avec la clôture ; ne devrait pas arriver si l'invariant
        // « sold ⟹ réserve atteinte » tient, mais protège en profondeur).
        if (!isReserveMet(lot.currentPrice, lot.reservePrice)) {
          this.logger.warn(`syncFromSoldLots: lot ${lot.id} sous le prix de réserve — ignoré`);
          skipped++;
          continue;
        }

        // Trouver l'enchère gagnante
        const winningBid = await this.bidsRepo.findOne({
          where: { lotId: lot.id, status: 'winning' },
          order: { amount: 'DESC' },
        }) || await this.bidsRepo.findOne({
          where: { lotId: lot.id },
          order: { amount: 'DESC' },
        });

        // DÉLÉGATION à createFromLot = source UNIQUE de création de paiement (même chaîne
        // que la clôture de vente : moteur de commissions V2 + Financial Settlement F0).
        // Auparavant ce chemin dupliquait un calcul legacy `total = adj + comm + TVA` qui
        // SURFACTURAIT la commission alors que F0 (acheteur = prix adjugé, commission
        // déduite côté vendeur) est actif → le lot réconcilié hors clôture était facturé
        // à tort. La délégation crée aussi le règlement (settlement) manquant.
        const payment = await this.createFromLot(lot, winningBid);
        if (payment) created++; else skipped++;
      } catch (err: any) {
        failed++;
        this.logger.error(`syncFromSoldLots: lot ${lot.id} échoué : ${err?.message}`);
      }
    }

    this.logger.log(`Sync payments: ${created} créés, ${skipped} ignorés, ${failed} en échec`);
    return { created, skipped, failed };
  }

  /**
   * Crée un paiement pour un seul lot (déjà passé en 'sold') et son enchère gagnante.
   * Sans duplication : ne crée rien si un paiement existe déjà pour ce lot.
   */
  async createFromLot(lot: any, winningBid: any): Promise<Payment | null> {
    // Garde PRIX DE RÉSERVE (defense-in-depth) : ne JAMAIS créer de paiement pour
    // un lot dont la meilleure offre n'atteint pas la réserve, quel que soit
    // l'appelant. La décision d'adjudication est prise à la clôture (crons) ;
    // ceci est le filet de sécurité au point unique de création de paiement.
    if (!isReserveMet(lot.current_price ?? lot.currentPrice, lot.reserve_price ?? lot.reservePrice)) {
      this.logger.warn(`createFromLot: lot ${lot.id} sous le prix de réserve — paiement NON créé`);
      return null;
    }

    const existing = await this.paymentsRepo.findOne({ where: { lotId: lot.id } });
    if (existing) {
      this.logger.log(`Payment already exists for lot ${lot.id} — skipped`);
      return existing;
    }

    const adjPrice = Number(lot.current_price || lot.currentPrice || lot.starting_price || lot.startingPrice || 0);
    // PHASE 7 — L'acheteur ne paie AUCUNE commission MazadTN (modèle courtier).
    // Le buyer_fee_percent legacy (même historique non nul) est IGNORÉ dans tout
    // NOUVEAU calcul de paiement (COM-U30/U31). F0 (actif) fait payer à l'acheteur
    // le seul prix adjugé ; la commission plateforme est déduite côté vendeur.
    let commPct  = 0;
    let commAmt  = 0;
    let vatAmt   = 0;
    let buyerNoPremium = false;
    let f0Settlement: any = null;

    // ───────────── PALIER 2.5 — DÉCISION FINANCIÈRE OFFICIELLE UNIQUE ─────────────
    // Sélection du moteur officiel : V2 (flag ON) → le taux VENDEUR par catégorie fait
    // AUTORITÉ sur le settlement ; sinon F0 (taux figé sale_financial_terms, inchangé).
    // Le settlement CONSOMME cette décision : F0 ne recalcule ni n'écrase plus V2.
    const saleType =
      lot.created_by_role && /bailiff|huissier|auctioneer/i.test(String(lot.created_by_role))
        ? 'BAILIFF_CREATED'
        : 'VOLUNTARY';
    const v2Official = this.commissionEngine ? this.commissionEngine.isV2Official() : false;

    let officialOpts: OfficialSettlementOpts | undefined = undefined; // undefined → F0 (rétrocompat exacte)
    // PALIER 3.0.3 — GEL IMPOSÉ : plus AUCUNE résolution live à la clôture. Le settlement lit
    // EXCLUSIVEMENT le snapshot figé du lot à la publication (fail-closed si absent/incomplet).
    const freezeEnforced = !!this.financialSettlement?.isFreezeEnforced?.();
    if (this.commissionEngine && v2Official && freezeEnforced) {
      officialOpts = { engine: 'V2' }; // marqueur : le taux vient du snapshot, pas d'ici
    } else if (this.commissionEngine && v2Official) {
      try {
        const categoryId = lot.category_id ?? lot.categoryId ?? null;
        const v2res = await this.commissionEngine.resolveSellerCommissionRule(categoryId);
        if (v2res.resolutionType === 'NONE' || v2res.defaultConflict) {
          throw new Error(`V2 non résoluble (type=${v2res.resolutionType} conflict=${v2res.defaultConflict})`);
        }
        const ruleSource: CommissionRuleSource =
          v2res.source === 'mapping' ? 'LEGACY'
            : v2res.source === 'global' ? 'GLOBAL'
              : v2res.resolutionType === 'PARENT' ? 'PARENT'
                : v2res.resolutionType === 'EXACT' ? 'DIRECT' : 'UNKNOWN';
        officialOpts = { officialSellerRatePercent: v2res.sellerRatePercent, engine: 'V2', ruleId: v2res.ruleId, ruleSource };
      } catch (e) {
        // FAIL-CLOSED : en V2 officiel, une décision invalide n'autorise AUCUN règlement
        // (aucun repli silencieux vers F0 qui rendrait le flag trompeur).
        this.logger.error(`[CommissionV2][official][CRITICAL] lot ${lot.id} — décision V2 impossible : ${(e as Error).message} → paiement NON créé`);
        return null;
      }
    }

    const lotNumber  = lot.lot_number || lot.lotNumber;
    const fallbackInvoiceNumber = buildInvoiceNumber(lot); // filet de sécurité (UUID, unique global)
    const endsAt = lot.ends_at || lot.endsAt;
    // Délai de paiement : PAYMENT_DEADLINE_BUSINESS_DAYS jours OUVRABLES après la
    // clôture de l'enchère (week-ends sautés ; fériés non exclus). Anciennement 15 j calendaires.
    const paymentDeadline = endsAt
      ? addBusinessDays(new Date(endsAt), PAYMENT_DEADLINE_BUSINESS_DAYS)
      : undefined;

    // ───────────── PALIER 2.8 — CLÔTURE FINANCIÈRE ATOMIQUE ─────────────
    // settlement + payment dans UNE SEULE transaction : aucune écriture partielle possible.
    // Toute erreur (décision V2, DB) → ROLLBACK complet (fail-closed). Toutes les écritures
    // utilisent l'EntityManager transactionnel (aucun repository global dans le chemin officiel).
    const saved = await this.dataSource.transaction(async (manager) => {
      // Idempotence + concurrence : re-contrôle dans la transaction (backstop = contrainte unique lot_id).
      const inTx = await manager.getRepository(Payment).findOne({ where: { lotId: lot.id } });
      if (inTx) return inTx;

      // Numérotation du bordereau acheteur : série séquentielle AP-AAAA-NNNNN si activée
      // (gaté INVOICE_AVIS_NUMBERING_ENABLED), sinon repli sur le numéro UUID. Fail-safe :
      // une erreur de séquence ne bloque JAMAIS la création du paiement.
      let invoiceNumber = fallbackInvoiceNumber;
      if (this.avisNumberingEnabled()) {
        try {
          invoiceNumber = await this.nextInvoiceNumber(manager);
        } catch (e: any) {
          this.logger.warn(`[Numérotation] séquence AP échouée, repli UUID: ${e?.message}`);
        }
      }

      // Settlement CONSOMME la décision officielle (F0 par défaut, V2 si autoritaire).
      // Manager-aware → même transaction. Une erreur ici ROLLBACK tout (pas de paiement orphelin).
      if (this.financialSettlement) {
        const settlement = await this.financialSettlement.createSettlementForLot(
          lot, saleType as any, null, officialOpts, manager,
        );
        if (settlement) {
          buyerNoPremium = true;
          f0Settlement = settlement;
          commPct = Number(settlement.platformCommissionPercent);
          commAmt = Number(settlement.platformCommissionTtc);
          vatAmt = Number(settlement.platformCommissionVat);
        }
      }

      // F0 actif → acheteur paie le prix adjugé ; sinon legacy (commission ajoutée).
      const total = buyerNoPremium
        ? Math.round(adjPrice * 1000) / 1000
        : Math.round((adjPrice + commAmt + vatAmt) * 1000) / 1000;

      const paymentData: DeepPartial<Payment> = {
        lotId:             lot.id,
        lotNumber:         lotNumber || undefined,
        lotTitle:          lot.title,
        winnerUserId:      winningBid?.bidder_user_id || winningBid?.bidderUserId || undefined,
        winnerName:        winningBid?.user_name      || winningBid?.userName     || undefined,
        winnerEmail:       winningBid?.user_email     || winningBid?.userEmail    || undefined,
        adjudicationPrice: adjPrice,
        commissionPercent: commPct,
        commissionAmount:  commAmt,
        vatAmount:         vatAmt,
        totalAmount:       total,
        status:            'pending' as PaymentStatus,
        invoiceNumber,
        paymentDeadline,
      };
      const pRepo = manager.getRepository(Payment);
      const savedPayment = await pRepo.save(pRepo.create(paymentData));

      // Banking Configuration Center — enqueue ATOMIQUE de la notification bancaire (Phase B seulement :
      // n'enqueue que si centre ET e-mail ON). Idempotent (unique payment_id+event_type). Best-effort.
      if (this.bankingConfig) {
        await this.bankingConfig.enqueueWinnerNotification(
          { paymentId: savedPayment.id, lotId: lot.id, winnerUserId: savedPayment.winnerUserId ?? null },
          manager,
        );
      }
      return savedPayment;
    });

    this.logger.log(
      `Payment created for lot ${lot.id} (${lot.title}) — total: ${saved.totalAmount} TND${buyerNoPremium ? ' [F0: acheteur = prix adjugé, commission déduite]' : ''} [atomic]`,
    );

    // Banking Configuration Center — snapshot bancaire IMMUABLE (best-effort, APRÈS commit).
    // Ne bloque JAMAIS le payment ; idempotent (unique payment_id). L'e-mail gagnant est
    // fail-closed (skip) si ce snapshot est absent (cf. sales.cron). Inerte si BANKING_CONFIG_CENTER_ENABLED=false.
    if (this.bankingConfig) {
      try {
        await this.bankingConfig.createSnapshotForPayment({
          paymentId: saved.id,
          settlementId: (f0Settlement as any)?.id ?? null,
          lotId: lot.id,
          reference: {
            saleNumber: lot.sale_number ?? lot.saleNumber ?? null,
            lotNumber: lotNumber ?? null,
            lotId: lot.id,
            buyerId: saved.winnerUserId ?? null,
            winnerId: saved.winnerUserId ?? null,
            paymentId: saved.id,
            settlementId: (f0Settlement as any)?.id ?? null,
            year: new Date().getUTCFullYear(),
          },
          paymentDueAt: (paymentDeadline as any) ?? null,
        });
      } catch (e) {
        this.logger.warn(`[BANKING] snapshot payment ${saved.id} non créé (non bloquant) : ${(e as Error).message}`);
      }
    }

    // Comparateur NON décisionnaire (shadow) — APRÈS commit, non bloquant, sans impact montant.
    if (this.commissionEngine) {
      try {
        await this.commissionEngine.shadowCompareSellerCommission(lot, adjPrice, {
          sellerRatePercent: f0Settlement ? Number(f0Settlement.platformCommissionPercent) : commPct,
          commissionAmount: f0Settlement ? Number(f0Settlement.platformCommissionTtc) : commAmt,
          sellerNetAmount: f0Settlement
            ? Number(f0Settlement.sellerNetAmount)
            : Math.round((adjPrice - commAmt) * 1000) / 1000,
        });
      } catch {
        /* shadow non bloquant — jamais d'impact sur le paiement */
      }
    }

    // G1.0 — Événement Growth (SHADOW, fire-and-forget, après commit)
    emitGrowth(this.eventEmitter, 'payment.created', { paymentId: saved.id, lotId: saved.lotId, winnerUserId: saved.winnerUserId, totalAmount: Number(saved.totalAmount) }, saved.winnerUserId ?? null);
    return saved;
  }

  /**
   * PALIER 3.0.3 Inc.1b — GEL FINANCIER À LA PUBLICATION d'une vente.
   * Pour CHAQUE lot publiable de la vente : résout le taux vendeur V2 (par catégorie),
   * puis fige un snapshot immuable (via l'orchestrateur atomique freezeSaleLotsFinancials).
   * À la clôture, le settlement lira EXCLUSIVEMENT ce snapshot (cf. createSettlementForLot,
   * gel imposé). Fail-closed : une catégorie non résoluble/en conflit ⇒ throw ⇒ publication
   * refusée (aucun snapshot partiel car appel dans une transaction — cf. cas F).
   *
   * Idempotent (freeze immuable) : rejouer sur une vente déjà figée renvoie les mêmes snapshots.
   * Ne fait RIEN si le moteur V2 ou le settlement engine sont absents (retourne { frozen: 0 }).
   * N'est appelé QUE lorsque COMMISSION_FREEZE_ENFORCED est actif (décidé par l'appelant/cron).
   */
  /** PALIER 3.0.3 — Le gel financier à la publication est-il imposé ? (passthrough public sûr). */
  freezeEnforced(): boolean {
    return !!this.financialSettlement?.isFreezeEnforced?.();
  }

  async freezeSalePublication(
    saleId: string,
    manager?: import('typeorm').EntityManager,
  ): Promise<{ frozen: number }> {
    if (!this.commissionEngine || !this.financialSettlement) return { frozen: 0 };
    if (!this.commissionEngine.isV2Official()) {
      // V2 non officiel : pas de gel par catégorie (le modèle de taux n'est pas V2). No-op sûr.
      return { frozen: 0 };
    }

    const q = manager
      ? (sql: string, params?: any[]) => manager.query(sql, params)
      : (sql: string, params?: any[]) => this.dataSource.query(sql, params);

    // Lots publiables (non terminaux) de la vente. category_id = clé catégorie (uuid).
    const lots: any[] = await q(
      `SELECT id, category_id, seller_id
         FROM mazadtn.lots
        WHERE sale_id = $1
          AND deleted_at IS NULL
          AND status NOT IN ('sold', 'unsold', 'closed', 'cancelled', 'rejected')`,
      [saleId],
    );
    if (lots.length === 0) return { frozen: 0 };

    const inputs = [] as any[];
    for (const lot of lots) {
      const categoryId = lot.category_id ?? null;
      // Résolution V2 (même chemin que la clôture) — fail-closed si non résoluble.
      const v2res: any = await this.commissionEngine.resolveSellerCommissionRule(categoryId);
      if (!v2res || v2res.resolutionType === 'NONE' || v2res.defaultConflict) {
        throw new BadRequestException({
          error: 'FINANCIAL_TERMS_LOCK_FAILED',
          message: `Publication vente ${saleId} refusée : lot ${lot.id} — taux vendeur V2 non résoluble (type=${v2res?.resolutionType} conflict=${v2res?.defaultConflict}).`,
        });
      }
      inputs.push({
        lotId: String(lot.id),
        saleId,
        sellerId: lot.seller_id ?? null,
        categoryUuid: categoryId,
        pricingRuleId: v2res.ruleId ?? null,
        resolutionType: v2res.resolutionType, // EXACT | PARENT | GLOBAL
        sellerRatePercent: Number(v2res.sellerRatePercent),
        engineVersion: 'V2',
        frozenBy: 'publication',
      });
    }

    // Atomique : toute erreur (catégorie manquante, DB) ROLLBACK tout si `manager` fourni.
    const snaps = await this.financialSettlement.freezeSaleLotsFinancials(inputs, manager);
    this.logger.log(`[FREEZE][publication] vente ${saleId} — ${snaps.length} lot(s) figé(s)`);
    return { frozen: snaps.length };
  }

  // ── Lecture ───────────────────────────────────────────────────────────────

  findAll(): Promise<Payment[]> {
    return this.paymentsRepo.find({ order: { createdAt: 'DESC' } });
  }

  // ── Routes acheteur ───────────────────────────────────────────────────────

  /** Retourne les paiements de l'acheteur connecté */
  findByUser(userId: string): Promise<Payment[]> {
    return this.paymentsRepo.find({
      where: { winnerUserId: userId },
      order: { createdAt: 'DESC' },
    });
  }

  /** Retourne un paiement spécifique pour l'acheteur (vérification de propriété) */
  async findOneForUser(id: string, userId: string): Promise<Payment> {
    const p = await this.paymentsRepo.findOne({ where: { id } });
    if (!p) throw new NotFoundException(`Payment ${id} introuvable`);
    if (p.winnerUserId !== userId) throw new ForbiddenException('Accès refusé');
    return p;
  }

  /**
   * L'acheteur soumet son paiement (sélection du moyen + référence transaction).
   * Marque le paiement comme "paid" et enregistre la méthode choisie.
   */
  /** Feature « code de retrait » gaté par env (défaut OFF — additif, aucun effet si absent). */
  private pickupEnabled(): boolean {
    return String(process.env.PICKUP_CODE_ENABLED || '').toLowerCase() === 'true';
  }

  /**
   * Paiement EN LIGNE (carte / PSP) — gaté par env `ONLINE_PAYMENT_ENABLED`.
   * DÉFAUT OFF : tant que l'intégration bancaire (autorisations + API de paiement)
   * n'est pas en place, l'acheteur NE PEUT PAS payer en ligne. Aucun passage
   * automatique à « payé », aucun code de retrait émis via ce canal.
   * Seul le paiement MANUEL (virement bancaire sur le RIB, confirmé par un
   * administrateur via markAsPaid) est autorisé. Réversible : passer
   * ONLINE_PAYMENT_ENABLED=true une fois le PSP réel intégré et autorisé.
   */
  private onlinePaymentEnabled(): boolean {
    return String(process.env.ONLINE_PAYMENT_ENABLED || '').toLowerCase() === 'true';
  }

  /**
   * Au passage à 'paid' : prépare (une seule fois) le code de retrait + le statut livraison
   * sur l'objet payment (NON persisté ici — l'appelant sauvegarde). Retourne le code généré
   * (pour l'e-mail après save) ou null si désactivé / déjà présent.
   */
  private preparePickupOnPaid(payment: Payment): string | null {
    if (!this.pickupEnabled()) return null;
    if (payment.pickupCode) return null; // idempotent
    const code = generatePickupCode();
    payment.pickupCode = code;
    payment.pickupCodeAt = new Date();
    payment.deliveryStatus = 'awaiting_pickup';
    return code;
  }

  /** Envoi best-effort du code de retrait à l'acheteur (après persistance). */
  private sendPickupCode(payment: Payment, code: string | null): void {
    if (!code || !payment.winnerEmail) return;
    void (async () => {
      // Coordonnées du vendeur (pour convenir du retrait) — jointure lots → sellers → users.
      // NB : payments.lot_id est TEXT et lots.id est UUID → cast obligatoire (l.id::text).
      let seller: any = null;
      try {
        const rows = await this.dataSource.query(
          `SELECT u.email AS email,
                  COALESCE(NULLIF(TRIM(u.phone_mobile), ''), NULLIF(TRIM(u.phone), '')) AS phone,
                  COALESCE(NULLIF(TRIM(s.address), ''), NULLIF(TRIM(u.postal_address), '')) AS address,
                  COALESCE(NULLIF(TRIM(s.company_name), ''), NULLIF(TRIM(s.display_name), ''),
                           NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''), u.email) AS name
             FROM mazadtn.lots l
             JOIN mazadtn.sellers s ON s.id = l.seller_id
             LEFT JOIN mazadtn.users u ON u.id = s.user_id
            WHERE l.id::text = $1
            LIMIT 1`,
          [payment.lotId],
        );
        seller = rows?.[0] || null;
      } catch (e: any) {
        this.logger.warn(`Pickup seller lookup failed: ${e?.message}`);
      }
      await this.emailService.sendPickupCodeEmail({
        email: payment.winnerEmail,
        name: payment.winnerName || payment.winnerEmail,
        lotTitle: payment.lotTitle || 'votre lot',
        lotNumber: payment.lotNumber || null,
        code,
        sellerName: seller?.name || null,
        sellerEmail: seller?.email || null,
        sellerPhone: seller?.phone || null,
        sellerAddress: seller?.address || null,
      });
    })().catch((err) => this.logger.error(`Pickup code email failed: ${err?.message}`));
  }

  async processPayment(
    id: string,
    userId: string,
    dto: { paymentMethod: string; transactionRef?: string; notes?: string },
  ): Promise<Payment> {
    const payment = await this.findOneForUser(id, userId);

    // SÉCURITÉ (2026-08-05) : paiement en ligne DÉSACTIVÉ tant que le PSP bancaire
    // n'est pas intégré. On refuse toute auto-validation par l'acheteur (sinon un
    // simple formulaire de carte marquerait le lot « payé » et émettrait un code de
    // retrait SANS encaissement réel). Seul le virement manuel + confirmation admin
    // (markAsPaid) est autorisé.
    if (!this.onlinePaymentEnabled()) {
      throw new BadRequestException({
        error: 'ONLINE_PAYMENT_DISABLED',
        message:
          "Le paiement en ligne n'est pas disponible pour le moment. Veuillez régler votre lot par VIREMENT BANCAIRE sur le RIB indiqué dans votre e-mail d'acquisition. Votre paiement sera confirmé par notre équipe dès réception du virement, puis votre code de retrait vous sera transmis.",
      });
    }

    if (payment.status === 'paid') {
      throw new ForbiddenException('Ce paiement a déjà été effectué');
    }
    if (payment.status === 'cancelled') {
      throw new ForbiddenException('Ce paiement a été annulé');
    }

    payment.status        = 'paid';
    payment.paidAt        = new Date();
    payment.paymentMethod = dto.paymentMethod;
    payment.notes         = dto.transactionRef
      ? `Référence: ${dto.transactionRef}${dto.notes ? ' — ' + dto.notes : ''}`
      : dto.notes || payment.notes;

    const pickupCode = this.preparePickupOnPaid(payment);
    const saved = await this.paymentsRepo.save(payment);
    this.sendPickupCode(saved, pickupCode);
    this.logger.log(`Paiement ${id} traité par acheteur ${userId} via ${dto.paymentMethod}`);
    // G1.0 — Événement Growth (SHADOW, fire-and-forget)
    emitGrowth(this.eventEmitter, 'payment.completed', { paymentId: saved.id, lotId: saved.lotId, winnerUserId: saved.winnerUserId, totalAmount: Number(saved.totalAmount), via: 'buyer' }, saved.winnerUserId ?? userId ?? null);
    return saved;
  }

  findByStatus(status: PaymentStatus): Promise<Payment[]> {
    return this.paymentsRepo.find({ where: { status }, order: { createdAt: 'DESC' } });
  }

  async findOne(id: string): Promise<Payment> {
    const p = await this.paymentsRepo.findOne({ where: { id } });
    if (!p) throw new NotFoundException(`Payment ${id} introuvable`);
    return p;
  }

  async getSummary(): Promise<{
    totalPaid: number;
    totalCommission: number;
    totalVat: number;
    countPaid: number;
    countPending: number;
    countOverdue: number;
  }> {
    const result = await this.paymentsRepo
      .createQueryBuilder('p')
      .select([
        'SUM(CASE WHEN p.status = \'paid\' THEN p.adjudication_price ELSE 0 END) as "totalPaid"',
        'SUM(CASE WHEN p.status = \'paid\' THEN p.commission_amount ELSE 0 END) as "totalCommission"',
        'SUM(CASE WHEN p.status = \'paid\' THEN p.vat_amount ELSE 0 END) as "totalVat"',
        'COUNT(CASE WHEN p.status = \'paid\'    THEN 1 END) as "countPaid"',
        'COUNT(CASE WHEN p.status = \'pending\' THEN 1 END) as "countPending"',
        'COUNT(CASE WHEN p.status = \'overdue\' THEN 1 END) as "countOverdue"',
      ])
      .getRawOne();

    return {
      totalPaid:       Number(result?.totalPaid       || 0),
      totalCommission: Number(result?.totalCommission || 0),
      totalVat:        Number(result?.totalVat        || 0),
      countPaid:       Number(result?.countPaid       || 0),
      countPending:    Number(result?.countPending    || 0),
      countOverdue:    Number(result?.countOverdue    || 0),
    };
  }

  // ── Mise à jour ───────────────────────────────────────────────────────────

  async markAsPaid(
    id: string,
    dto: { paymentMethod?: string; notes?: string },
  ): Promise<Payment> {
    const payment = await this.findOne(id);
    payment.status        = 'paid';
    payment.paidAt        = new Date();
    payment.paymentMethod = dto.paymentMethod || payment.paymentMethod;
    payment.notes         = dto.notes         || payment.notes;
    const pickupCode = this.preparePickupOnPaid(payment);
    const saved = await this.paymentsRepo.save(payment);
    this.sendPickupCode(saved, pickupCode);
    // G1.0 — Événement Growth (SHADOW, fire-and-forget)
    emitGrowth(this.eventEmitter, 'payment.completed', { paymentId: saved.id, lotId: saved.lotId, winnerUserId: saved.winnerUserId, totalAmount: Number(saved.totalAmount), via: 'admin' }, saved.winnerUserId ?? null);
    return saved;
  }

  async markAsOverdue(id: string): Promise<Payment> {
    const payment = await this.findOne(id);
    payment.status = 'overdue';
    const saved = await this.paymentsRepo.save(payment);
    // G1.0 — Événement Growth (SHADOW, fire-and-forget)
    emitGrowth(this.eventEmitter, 'payment.overdue', { paymentId: saved.id, lotId: saved.lotId, winnerUserId: saved.winnerUserId, totalAmount: Number(saved.totalAmount) }, saved.winnerUserId ?? null);
    return saved;
  }

  async updateNotes(id: string, notes: string): Promise<Payment> {
    const payment = await this.findOne(id);
    payment.notes = notes;
    return this.paymentsRepo.save(payment);
  }

  // ── Relance ───────────────────────────────────────────────────────────────

  async sendRelance(id: string): Promise<{ success: boolean; error?: string }> {
    const payment = await this.findOne(id);

    if (!payment.winnerEmail) {
      return { success: false, error: 'Aucune adresse email pour cet acheteur' };
    }

    // Banque + RIB depuis le Centre de configuration bancaire (config ACTIVE, source
    // unique). Si aucune config active → banking null → l'e-mail affiche l'invite à
    // compléter. Non bloquant : n'empêche jamais l'envoi de la relance.
    let banking: {
      beneficiaryName?: string | null;
      bankName?: string | null;
      iban?: string | null;
      bankBranch?: string | null;
    } | null = null;
    try {
      const cfg = await this.bankingConfig?.resolveActiveOrNull?.();
      if (cfg) {
        banking = {
          beneficiaryName: (cfg as any).beneficiaryName ?? null,
          bankName: (cfg as any).bankName ?? null,
          iban: (cfg as any).iban ?? null,
          bankBranch: (cfg as any).bankBranch ?? null,
        };
      }
    } catch (e: any) {
      this.logger.warn(`[Relance] résolution config bancaire échouée: ${e?.message}`);
    }

    const buyerCompany = await this.resolveBuyerCompany(payment.winnerUserId);
    const result = await this.emailService.sendPaymentReminderEmail(payment, banking, buyerCompany);

    if (result.success) {
      payment.relanceCount   = (payment.relanceCount || 0) + 1;
      payment.lastRelanceAt  = new Date();
      // Passer en overdue après la 1ère relance si délai dépassé
      if (
        payment.status === 'pending' &&
        payment.paymentDeadline &&
        new Date() > new Date(payment.paymentDeadline)
      ) {
        payment.status = 'overdue';
      }
      await this.paymentsRepo.save(payment);
    }

    return result;
  }

  // ── Numérotation séquentielle du bordereau acheteur (série AP-AAAA-NNNNN) ──

  /** Drapeau : active la série séquentielle AP-. OFF par défaut → numéro UUID (legacy). */
  private avisNumberingEnabled(): boolean {
    return String(process.env.INVOICE_AVIS_NUMBERING_ENABLED || '')
      .trim().toLowerCase() === 'true';
  }

  /**
   * Numéro de bordereau suivant, ATOMIQUE, DANS la transaction fournie. L'UPSERT
   * ... RETURNING pose un verrou de ligne (série, année) : deux clôtures concurrentes
   * obtiennent des numéros séquentiels, et un ROLLBACK libère le numéro (ni doublon ni
   * trou). Ne JAMAIS appeler hors d'une transaction de création de paiement.
   */
  private async nextInvoiceNumber(manager: EntityManager, series = 'AP'): Promise<string> {
    const year = new Date().getFullYear();
    const rows = await manager.query(
      `INSERT INTO mazadtn.invoice_number_sequences (series, year, last_number)
       VALUES ($1, $2, 1)
       ON CONFLICT (series, year)
       DO UPDATE SET last_number = mazadtn.invoice_number_sequences.last_number + 1,
                     updated_at = NOW()
       RETURNING last_number`,
      [series, year],
    );
    const n = Number(rows?.[0]?.last_number);
    if (!Number.isFinite(n) || n <= 0) {
      throw new Error('séquence de numérotation invalide');
    }
    return `${series}-${year}-${String(n).padStart(5, '0')}`;
  }

  // ── PDF du bordereau acheteur ──────────────────────────────────────────────

  /**
   * Génère le PDF du bordereau acheteur pour un paiement APPARTENANT à l'acheteur.
   * Réutilise le template PARTAGÉ (buildBuyerAvisHtml) → identique à l'e-mail. Le
   * banking est résolu en LIVE (RIB à jour). `findOneForUser` garantit la propriété.
   */
  async buildAvisPdf(id: string, userId: string): Promise<{ buffer: Buffer; filename: string }> {
    const payment = await this.findOneForUser(id, userId);
    let banking: AvisBanking | null = null;
    try {
      const cfg = await this.bankingConfig?.resolveActiveOrNull?.();
      if (cfg) {
        banking = {
          beneficiaryName: (cfg as any).beneficiaryName ?? null,
          bankName: (cfg as any).bankName ?? null,
          iban: (cfg as any).iban ?? null,
          bankBranch: (cfg as any).bankBranch ?? null,
        };
      }
    } catch (e: any) {
      this.logger.warn(`[avis-pdf] résolution config bancaire échouée: ${e?.message}`);
    }
    const qrDataUri = await buildAvisQrDataUri(payment);
    const buyerCompany = await this.resolveBuyerCompany(payment.winnerUserId);
    const html = buildBuyerAvisHtml(payment, banking, { qrDataUri, buyerCompany });
    const buffer = await this.renderHtmlToPdf(html);
    const no = payment.invoiceNumber || `AP-${String(payment.id).slice(0, 8).toUpperCase()}`;
    return { buffer, filename: `bordereau-${no}.pdf` };
  }

  // ── Facture acheteur GROUPÉE (multi-lots, modèle courtier, TVA sur commission) ──

  /**
   * Identité SOCIÉTÉ de l'acheteur : si l'acheteur (winner_user_id) possède un profil
   * vendeur professionnel avec raison sociale, la facture/bordereau est établi au nom
   * de la société (raison sociale + Matricule Fiscal + adresse). Sinon null → nom perso.
   */
  private async resolveBuyerCompany(userId?: string | null): Promise<BuyerCompany | null> {
    if (!userId || !this.dataSource) return null;
    try {
      const rows = await this.dataSource.query(
        `SELECT company_name, tax_id, address
           FROM mazadtn.sellers
          WHERE user_id = $1 AND COALESCE(company_name, '') <> ''
          LIMIT 1`,
        [userId],
      );
      const r = rows?.[0];
      if (!r?.company_name) return null;
      return { name: String(r.company_name), taxId: r.tax_id ?? null, address: r.address ?? null };
    } catch {
      return null;
    }
  }

  /** Résout la config bancaire ACTIVE (best-effort, non bloquant). */
  private async resolveBankingOrNull(): Promise<AvisBanking | null> {
    try {
      const cfg = await this.bankingConfig?.resolveActiveOrNull?.();
      if (!cfg) return null;
      return {
        beneficiaryName: (cfg as any).beneficiaryName ?? null,
        bankName: (cfg as any).bankName ?? null,
        iban: (cfg as any).iban ?? null,
        bankBranch: (cfg as any).bankBranch ?? null,
      };
    } catch (e: any) {
      this.logger.warn(`[facture] résolution config bancaire échouée: ${e?.message}`);
      return null;
    }
  }

  /**
   * Construit la facture acheteur GROUPÉE d'un acheteur (tous ses lots) :
   *  - s'il a des lots NON réglés (pending/overdue) → facture PROFORMA de ces lots ;
   *  - sinon (tous réglés) → facture ACQUITTÉE de ses lots payés.
   * Numéro : buyer_invoice_number s'il existe (posé à l'acquittement), sinon
   * référence proforma déterministe PRO-<8 hex de l'userId>.
   */
  async getBuyerInvoiceGroup(
    userId: string,
  ): Promise<{ group: BuyerInvoiceGroup; payments: Payment[] } | null> {
    const all = await this.paymentsRepo.find({
      where: { winnerUserId: userId },
      order: { createdAt: 'ASC' },
    });
    if (!all.length) return null;
    const unpaid = all.filter((p) => p.status === 'pending' || p.status === 'overdue');
    const scope = unpaid.length ? unpaid : all.filter((p) => p.status === 'paid');
    if (!scope.length) return null;
    const isPaid = unpaid.length === 0;
    const first = scope[0];
    const grouped = scope.find((p) => p.buyerInvoiceNumber)?.buyerInvoiceNumber || null;
    const proformaRef = `PRO-${String(userId).replace(/-/g, '').toUpperCase().slice(0, 8)}`;
    const deadlines = scope.map((p) => p.paymentDeadline).filter(Boolean) as Date[];
    const deadline = deadlines.length
      ? deadlines.sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0]
      : null;
    const paidDates = scope.map((p) => p.paidAt).filter(Boolean) as Date[];
    const buyerCompany = await this.resolveBuyerCompany(userId);
    const group: BuyerInvoiceGroup = {
      invoiceNumber: grouped || proformaRef,
      buyerName: first.winnerName || null,
      buyerEmail: first.winnerEmail || null,
      buyerCompany,
      isPaid,
      issuedAt: first.createdAt || null,
      paidAt: paidDates.length
        ? paidDates.sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0]
        : null,
      deadline,
      lots: scope.map((p) => ({
        lotNumber: p.lotNumber ?? null,
        lotTitle: p.lotTitle ?? null,
        adjudicationPrice: Number(p.adjudicationPrice || 0),
        pickupCode: p.pickupCode ?? null,
      })),
    };
    return { group, payments: scope };
  }

  /** PDF de la facture acheteur groupée pour l'acheteur connecté. */
  async buildBuyerInvoicePdf(userId: string): Promise<{ buffer: Buffer; filename: string }> {
    const data = await this.getBuyerInvoiceGroup(userId);
    if (!data) throw new NotFoundException('Aucun lot à facturer');
    const banking = await this.resolveBankingOrNull();
    const qrDataUri = await buildBuyerInvoiceQrDataUri();
    const html = buildBuyerInvoiceHtml(data.group, banking, { qrDataUri });
    const buffer = await this.renderHtmlToPdf(html);
    return { buffer, filename: `facture-${data.group.invoiceNumber}.pdf` };
  }

  /**
   * Admin — regroupe les paiements NON réglés (pending/overdue) par acheteur, pour la
   * validation « facture entière en 1 clic ». Un item = un acheteur + ses lots + total.
   */
  async getBuyerInvoiceSummaries(): Promise<
    Array<{
      winnerUserId: string;
      winnerName: string | null;
      winnerEmail: string | null;
      count: number;
      total: number;
      lots: Array<{
        id: string;
        lotNumber: string | null;
        lotTitle: string | null;
        adjudicationPrice: number;
        status: string;
      }>;
    }>
  > {
    const rows = await this.paymentsRepo.find({
      where: [
        { status: 'pending' as PaymentStatus },
        { status: 'overdue' as PaymentStatus },
      ],
      order: { createdAt: 'ASC' },
    });
    const byBuyer = new Map<string, any>();
    for (const p of rows) {
      if (!p.winnerUserId) continue;
      if (!byBuyer.has(p.winnerUserId)) {
        byBuyer.set(p.winnerUserId, {
          winnerUserId: p.winnerUserId,
          winnerName: p.winnerName || null,
          winnerEmail: p.winnerEmail || null,
          count: 0,
          total: 0,
          lots: [],
        });
      }
      const g = byBuyer.get(p.winnerUserId);
      g.count += 1;
      g.total += Number(p.adjudicationPrice || 0);
      g.lots.push({
        id: p.id,
        lotNumber: p.lotNumber || null,
        lotTitle: p.lotTitle || null,
        adjudicationPrice: Number(p.adjudicationPrice || 0),
        status: p.status,
      });
    }
    return Array.from(byBuyer.values()).sort((a, b) => b.total - a.total);
  }

  /**
   * Admin — VALIDE en 1 clic le paiement de TOUS les lots non réglés d'un acheteur.
   * Transaction : assigne UN numéro de facture groupé (AP-AAAA-NNNNN), passe chaque
   * lot à 'paid' + prépare le code de retrait ; puis (hors transaction) envoie UNE
   * facture acquittée par e-mail avec le PDF en pièce jointe. Idempotent par lot.
   */
  async payBuyerInvoice(
    userId: string,
    dto: { paymentMethod?: string; notes?: string },
  ): Promise<{ invoiceNumber: string; count: number; total: number }> {
    const result = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Payment);
      const scope = await repo.find({
        where: [
          { winnerUserId: userId, status: 'pending' as PaymentStatus },
          { winnerUserId: userId, status: 'overdue' as PaymentStatus },
        ],
        order: { createdAt: 'ASC' },
      });
      if (!scope.length) {
        throw new BadRequestException('Aucun lot non réglé pour cet acheteur');
      }
      // Réutilise un numéro groupé déjà posé, sinon en génère un nouveau (série AP).
      let invoiceNumber =
        scope.find((p) => p.buyerInvoiceNumber)?.buyerInvoiceNumber || null;
      if (!invoiceNumber) {
        invoiceNumber = this.avisNumberingEnabled()
          ? await this.nextInvoiceNumber(manager, 'AP')
          : `AP-${new Date().getFullYear()}-${String(userId).replace(/-/g, '').toUpperCase().slice(0, 8)}`;
      }
      const now = new Date();
      let total = 0;
      for (const p of scope) {
        p.status = 'paid';
        p.paidAt = now;
        p.paymentMethod = dto.paymentMethod || p.paymentMethod || 'virement';
        if (dto.notes) p.notes = dto.notes;
        p.buyerInvoiceNumber = invoiceNumber;
        this.preparePickupOnPaid(p); // génère le code de retrait (si activé) sur l'objet
        total += Number(p.adjudicationPrice || 0);
      }
      await repo.save(scope);
      return { invoiceNumber, count: scope.length, total, paymentsSnapshot: scope };
    });

    // Hors transaction : événements Growth + e-mail facture acquittée (PDF joint).
    const paid = (result as any).paymentsSnapshot as Payment[];
    for (const p of paid) {
      emitGrowth(
        this.eventEmitter,
        'payment.completed',
        { paymentId: p.id, lotId: p.lotId, winnerUserId: p.winnerUserId, totalAmount: Number(p.totalAmount), via: 'admin-group' },
        p.winnerUserId ?? null,
      );
    }
    this.sendBuyerInvoiceAcquittee(userId).catch((err) =>
      this.logger.error(`Envoi facture acquittée échoué (${userId}): ${err?.message}`),
    );

    return { invoiceNumber: result.invoiceNumber, count: result.count, total: result.total };
  }

  /** Envoi best-effort de la facture acquittée groupée (PDF joint) à l'acheteur. */
  private async sendBuyerInvoiceAcquittee(userId: string): Promise<void> {
    const data = await this.getBuyerInvoiceGroup(userId);
    if (!data || !data.group.buyerEmail) return;
    const banking = await this.resolveBankingOrNull();
    const qrDataUri = await buildBuyerInvoiceQrDataUri();
    const html = buildBuyerInvoiceHtml(data.group, banking, { qrDataUri });
    const pdf = await this.renderHtmlToPdf(html).catch(() => null);
    await this.emailService.send({
      to: data.group.buyerEmail,
      subject: `Facture acquittée ${data.group.invoiceNumber} — ${data.group.lots.length} lot(s) | MazadTN`,
      html,
      ...(pdf
        ? { attachments: [{ filename: `facture-${data.group.invoiceNumber}.pdf`, content: pdf, contentType: 'application/pdf' }] }
        : {}),
    });
  }

  /** HTML → PDF : Puppeteer (Chromium, fidèle) ; repli pdfkit (texte) si indisponible. */
  private async renderHtmlToPdf(html: string): Promise<Buffer> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const puppeteer = require('puppeteer-core');
      const browser = await puppeteer.launch({
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/chromium-browser',
        headless: 'new',
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      });
      try {
        const page = await browser.newPage();
        await page.setContent(html, { waitUntil: 'networkidle0' });
        const pdf = await page.pdf({
          format: 'A4',
          printBackground: true,
          margin: { top: '10mm', bottom: '10mm', left: '8mm', right: '8mm' },
        });
        return Buffer.from(pdf);
      } finally {
        await browser.close();
      }
    } catch (e: any) {
      this.logger.warn(`[avis-pdf] puppeteer KO (${e?.message}) → repli pdfkit`);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const PDFDocument = require('pdfkit');
      return await new Promise<Buffer>((resolve, reject) => {
        try {
          const doc = new PDFDocument({ size: 'A4', margin: 50 });
          const chunks: Buffer[] = [];
          doc.on('data', (c: Buffer) => chunks.push(c));
          doc.on('error', reject);
          doc.on('end', () => resolve(Buffer.concat(chunks)));
          const text = html
            .replace(/<style[\s\S]*?<\/style>/gi, '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          doc.fontSize(13).text('MazadTN — Bordereau acheteur (PROFORMA)', { align: 'center' });
          doc.moveDown().fontSize(9).text(text.slice(0, 3500));
          doc.end();
        } catch (err) {
          reject(err);
        }
      });
    }
  }

  // ── Auto-overdue (appelé par cron si nécessaire) ──────────────────────────

  async autoMarkOverdue(): Promise<number> {
    const now = new Date();
    const overdue = await this.paymentsRepo
      .createQueryBuilder('p')
      .where('p.status = :s', { s: 'pending' })
      .andWhere('p.payment_deadline IS NOT NULL')
      .andWhere('p.payment_deadline < :now', { now })
      .getMany();

    let count = 0;
    for (const p of overdue) {
      p.status = 'overdue';
      const saved = await this.paymentsRepo.save(p);
      // G1.0 — Événement Growth (SHADOW, fire-and-forget)
      emitGrowth(this.eventEmitter, 'payment.overdue', { paymentId: saved.id, lotId: saved.lotId, winnerUserId: saved.winnerUserId, totalAmount: Number(saved.totalAmount), via: 'cron' }, saved.winnerUserId ?? null);
      count++;
    }
    return count;
  }

  // ── Relances automatiques (dunning) — cadence J0 / J+2 / J+4 après échéance ──
  //
  // Réutilise sendRelance() (incrémente relanceCount + lastRelanceAt + bascule
  // pending→overdue si échu, e-mail bordereau/relance). La décision « relance due
  // aujourd'hui ? » est déléguée à la fonction PURE isRelanceDue() (testée).
  // Idempotent : au plus 1 relance / jour / paiement, plafonné à
  // RELANCE_OFFSETS_DAYS.length. Gaté par le cron appelant (PAYMENT_AUTO_RELANCE_ENABLED).
  async autoSendDunningRelances(): Promise<{ sent: number; considered: number }> {
    const now = new Date();
    const candidates = await this.paymentsRepo
      .createQueryBuilder('p')
      .where('p.status IN (:...st)', { st: ['pending', 'overdue'] })
      .andWhere('p.payment_deadline IS NOT NULL')
      .andWhere('p.payment_deadline <= :now', { now })
      .andWhere('COALESCE(p.relance_count, 0) < :max', { max: RELANCE_OFFSETS_DAYS.length })
      .andWhere('p.winner_email IS NOT NULL')
      .getMany();

    let sent = 0;
    for (const p of candidates) {
      const due = isRelanceDue({
        status: p.status,
        paymentDeadline: p.paymentDeadline,
        relanceCount: p.relanceCount,
        lastRelanceAt: p.lastRelanceAt,
        now,
      });
      if (!due) continue;
      try {
        const res = await this.sendRelance(p.id);
        if (res.success) sent += 1;
        else this.logger.warn(`[dunning] relance non envoyée pour ${p.id}: ${res.error || 'échec'}`);
      } catch (e: any) {
        this.logger.warn(`[dunning] relance en erreur pour ${p.id}: ${e?.message}`);
      }
    }
    return { sent, considered: candidates.length };
  }

  // ── Défaut définitif (Phase 2) — non payé au-delà du délai de grâce (J+5) ────
  //
  // Pour chaque paiement en défaut : (1) paiement → `cancelled` (défaut acté,
  // notes horodatées) ; (2) le lot associé, s'il est `sold`, repasse en `unsold`
  // = « à retraiter » (rendu au vendeur, re-mise en vente MANUELLE via le flux
  // existant) ; (3) log d'audit activity_logs ; (4) event Growth (SHADOW) ;
  // (5) notification vendeur best-effort. Idempotent : n'agit que sur pending/overdue
  // + lot sold. Gaté par le cron appelant (PAYMENT_DEFAULT_ENABLED). NE TOUCHE PAS
  // aux snapshots de commission figés (aucun encaissement réel : paiement simulé).
  async processDefaultedPayments(
    opts: { forfeitCaution?: boolean; suspendBuyer?: boolean } = {},
  ): Promise<{ defaulted: number; lotsReturned: number; cautionsForfeited: number; buyersSuspended: number; considered: number }> {
    const now = new Date();
    const candidates = await this.paymentsRepo
      .createQueryBuilder('p')
      .where('p.status IN (:...st)', { st: ['pending', 'overdue'] })
      .andWhere('p.payment_deadline IS NOT NULL')
      .andWhere('p.payment_deadline <= :now', { now })
      .getMany();

    let defaulted = 0;
    let lotsReturned = 0;
    let cautionsForfeited = 0;
    let buyersSuspended = 0;
    for (const p of candidates) {
      if (!isPaymentDefaulted({ status: p.status, paymentDeadline: p.paymentDeadline, now })) continue;
      try {
        // (1) Paiement → cancelled (défaut acté)
        p.status = 'cancelled';
        const stamp = now.toISOString().slice(0, 10);
        p.notes = [p.notes, `Défaut de paiement (non réglé après ${PAYMENT_DEFAULT_GRACE_DAYS} j) — ${stamp}`]
          .filter(Boolean)
          .join(' | ');
        const saved = await this.paymentsRepo.save(p);
        defaulted += 1;

        // (2) Lot associé : sold → unsold (« à retraiter »), seulement si encore sold
        let lotReturned = false;
        try {
          const upd = await this.dataSource.query(
            `UPDATE mazadtn.lots SET status = 'unsold', updated_at = NOW()
             WHERE id::text = $1 AND status = 'sold'`,
            [String(saved.lotId)],
          );
          // pg renvoie [ [], rowCount ] ou un objet ; on détecte via un SELECT léger de contrôle
          const chk = await this.dataSource.query(
            `SELECT status FROM mazadtn.lots WHERE id::text = $1 LIMIT 1`,
            [String(saved.lotId)],
          );
          lotReturned = chk?.[0]?.status === 'unsold';
          if (lotReturned) lotsReturned += 1;
          void upd;
        } catch (e: any) {
          this.logger.warn(`[default] MAJ lot ${saved.lotId} échouée: ${e?.message}`);
        }

        // (3) Audit
        try {
          await this.dataSource.query(
            `INSERT INTO mazadtn.activity_logs (id, action, entity, entity_id, user_email, user_name, details, metadata, created_at)
             VALUES (gen_random_uuid(), 'payment_defaulted', 'payment', $1, $2, $3, $4, $5, NOW())`,
            [
              saved.id,
              saved.winnerEmail || null,
              saved.winnerName || null,
              `Défaut de paiement — lot ${saved.lotTitle || saved.lotId}${lotReturned ? ' (rendu au vendeur : à retraiter)' : ''}`,
              JSON.stringify({ lotId: saved.lotId, lotReturned, graceDays: PAYMENT_DEFAULT_GRACE_DAYS, totalAmount: Number(saved.totalAmount) }),
            ],
          );
        } catch (e: any) {
          this.logger.warn(`[default] audit log échoué pour ${saved.id}: ${e?.message}`);
        }

        // (4) Event Growth (SHADOW, fire-and-forget)
        emitGrowth(this.eventEmitter, 'payment.defaulted', { paymentId: saved.id, lotId: saved.lotId, winnerUserId: saved.winnerUserId, totalAmount: Number(saved.totalAmount), lotReturned }, saved.winnerUserId ?? null);

        // (5) Notification vendeur best-effort (ne bloque jamais)
        this.notifySellerOfDefault(saved, lotReturned).catch((e) =>
          this.logger.warn(`[default] notif vendeur échouée pour ${saved.id}: ${e?.message}`),
        );

        // (6) Phase 3 — forfait de caution (ENREGISTREMENT seul, pas d'encaissement)
        if (opts.forfeitCaution) {
          try {
            if (await this.forfeitCautionForDefault(saved)) cautionsForfeited += 1;
          } catch (e: any) {
            this.logger.warn(`[default] forfait caution échoué pour ${saved.id}: ${e?.message}`);
          }
        }

        // (7) Phase 3 — suspension du compte acheteur (bloque le login → l'enchère)
        if (opts.suspendBuyer) {
          try {
            if (await this.suspendBuyerForDefault(saved)) buyersSuspended += 1;
          } catch (e: any) {
            this.logger.warn(`[default] suspension acheteur échouée pour ${saved.id}: ${e?.message}`);
          }
        }
      } catch (e: any) {
        this.logger.error(`[default] traitement échoué pour ${p.id}: ${e?.message}`);
      }
    }
    return { defaulted, lotsReturned, cautionsForfeited, buyersSuspended, considered: candidates.length };
  }

  /**
   * Phase 3 — marque la caution FORFAITE pour l'inscription (sale, acheteur) liée au
   * paiement en défaut. ENREGISTREMENT SEUL (pas d'encaissement : caution simulée).
   * Résout la vente via le lot. Best-effort ; renvoie true si une ligne a été marquée.
   */
  private async forfeitCautionForDefault(payment: Payment): Promise<boolean> {
    const saleRow = (
      await this.dataSource.query(
        `SELECT sale_id::text AS sale_id FROM mazadtn.lots WHERE id::text = $1 LIMIT 1`,
        [String(payment.lotId)],
      )
    )?.[0];
    const saleId = saleRow?.sale_id;
    if (!saleId || !payment.winnerUserId) return false;

    const rows = await this.dataSource.query(
      `UPDATE mazadtn.sale_registrations
         SET caution_forfeited = true, caution_forfeited_at = NOW(), updated_at = NOW()
       WHERE sale_id::text = $1 AND buyer_user_id::text = $2 AND caution_forfeited = false
       RETURNING caution_amount`,
      [String(saleId), String(payment.winnerUserId)],
    );
    if (!rows?.length) return false;

    await this.dataSource
      .query(
        `INSERT INTO mazadtn.activity_logs (id, action, entity, entity_id, user_email, user_name, details, metadata, created_at)
         VALUES (gen_random_uuid(), 'caution_forfeited', 'sale_registration', $1, $2, $3, $4, $5, NOW())`,
        [
          saleId,
          payment.winnerEmail || null,
          payment.winnerName || null,
          `Caution forfaite (défaut de paiement) — lot ${payment.lotTitle || payment.lotId} — enregistrement seul (pas d'encaissement, PSP absent)`,
          JSON.stringify({ saleId, paymentId: payment.id, cautionAmount: Number(rows[0]?.caution_amount ?? 0) }),
        ],
      )
      .catch(() => undefined);
    return true;
  }

  /**
   * Phase 3 — suspend le compte de l'acheteur défaillant (status → 'suspended'), ce qui
   * BLOQUE la connexion (auth exige status ACTIVE) donc l'enchère. Ne suspend QUE des
   * comptes acheteurs actifs (jamais staff/vendeur — cf. canAutoSuspendRole). Réversible
   * par l'admin. Best-effort ; renvoie true si le compte a été suspendu.
   */
  private async suspendBuyerForDefault(payment: Payment): Promise<boolean> {
    if (!payment.winnerUserId) return false;
    const userRow = (
      await this.dataSource.query(
        `SELECT role, status FROM mazadtn.users WHERE id::text = $1 LIMIT 1`,
        [String(payment.winnerUserId)],
      )
    )?.[0];
    if (!userRow) return false;
    if (String(userRow.status || '').toLowerCase() !== 'active') return false; // déjà non-actif
    if (!canAutoSuspendRole(userRow.role)) return false; // staff / vendeur → jamais auto

    const rows = await this.dataSource.query(
      `UPDATE mazadtn.users SET status = 'suspended', updated_at = NOW()
       WHERE id::text = $1 AND LOWER(status) = 'active'
       RETURNING id`,
      [String(payment.winnerUserId)],
    );
    if (!rows?.length) return false;

    await this.dataSource
      .query(
        `INSERT INTO mazadtn.activity_logs (id, action, entity, entity_id, user_email, user_name, details, metadata, created_at)
         VALUES (gen_random_uuid(), 'buyer_suspended', 'user', $1, $2, $3, $4, $5, NOW())`,
        [
          String(payment.winnerUserId),
          payment.winnerEmail || null,
          payment.winnerName || null,
          `Compte acheteur suspendu (défaut de paiement) — lot ${payment.lotTitle || payment.lotId}. Réactivation par l'admin.`,
          JSON.stringify({ paymentId: payment.id, reason: 'payment_default' }),
        ],
      )
      .catch(() => undefined);
    emitGrowth(this.eventEmitter, 'buyer.suspended', { userId: payment.winnerUserId, paymentId: payment.id, reason: 'payment_default' }, payment.winnerUserId ?? null);
    return true;
  }

  /** Notifie le vendeur qu'un lot lui est rendu suite au défaut de l'acheteur. Best-effort. */
  private async notifySellerOfDefault(payment: Payment, lotReturned: boolean): Promise<void> {
    try {
      const row = (
        await this.dataSource.query(
          `SELECT COALESCE(s.company_name, s.display_name, s.email) AS seller_name, s.email AS seller_email
           FROM mazadtn.lots l LEFT JOIN mazadtn.sellers s ON s.id = l.seller_id
           WHERE l.id::text = $1 LIMIT 1`,
          [String(payment.lotId)],
        )
      )?.[0];
      const to = row?.seller_email;
      if (!to) return;
      const subject = `Lot « ${payment.lotTitle || 'Lot'} » — défaut de paiement de l'acheteur`;
      const html = `<p>Bonjour ${row?.seller_name || ''},</p>
<p>L'acheteur du lot <strong>${payment.lotTitle || payment.lotId}</strong> n'a pas réglé dans le délai imparti (défaut constaté après ${PAYMENT_DEFAULT_GRACE_DAYS} jours).</p>
<p>${lotReturned ? "Le lot vous est <strong>rendu</strong> et repasse en statut « invendu » : vous (ou l'équipe MazadTN) pouvez le remettre en vente." : "Le statut du lot est inchangé — l'équipe MazadTN reviendra vers vous."}</p>
<p>— MazadTN</p>`;
      await this.emailService.send({ to, subject, html });
    } catch {
      /* best-effort */
    }
  }

  // ── Vue admin « Impayés & Défauts » (lecture seule, agrégée) ─────────────────
  //
  // 4 listes : paiements en retard (overdue), paiements en défaut (cancelled +
  // note « Défaut de paiement »), comptes acheteurs suspendus, cautions forfaites.
  // Best-effort : chaque bloc en try/catch → une erreur n'empêche pas les autres.
  async getAdminDunningOverview(): Promise<{
    overdue: any[];
    defaults: any[];
    suspendedBuyers: any[];
    forfeitedCautions: any[];
    counts: Record<string, number>;
  }> {
    const safe = async (q: Promise<any[]>): Promise<any[]> => {
      try { return (await q) || []; } catch (e: any) { this.logger.warn(`[dunning-admin] requête échouée: ${e?.message}`); return []; }
    };

    const overdue = await safe(this.dataSource.query(
      `SELECT id, lot_id, lot_title, lot_number, winner_user_id, winner_name, winner_email,
              adjudication_price, total_amount, status, payment_deadline, relance_count,
              last_relance_at, invoice_number
       FROM mazadtn.payments
       WHERE status = 'overdue'
       ORDER BY payment_deadline ASC NULLS LAST
       LIMIT 500`,
    ));

    const defaults = await safe(this.dataSource.query(
      `SELECT id, lot_id, lot_title, lot_number, winner_user_id, winner_name, winner_email,
              adjudication_price, total_amount, status, payment_deadline, notes, updated_at
       FROM mazadtn.payments
       WHERE status = 'cancelled' AND notes ILIKE '%Défaut de paiement%'
       ORDER BY updated_at DESC
       LIMIT 500`,
    ));

    const suspendedBuyers = await safe(this.dataSource.query(
      `SELECT id, email,
              NULLIF(TRIM(CONCAT(COALESCE(first_name,''),' ',COALESCE(last_name,''))),'') AS full_name,
              role, status, updated_at
       FROM mazadtn.users
       WHERE LOWER(status) = 'suspended'
       ORDER BY updated_at DESC
       LIMIT 500`,
    ));

    const forfeitedCautions = await safe(this.dataSource.query(
      `SELECT sr.id, sr.sale_id, sr.buyer_user_id, sr.buyer_name, sr.buyer_email,
              sr.caution_amount, sr.caution_forfeited_at,
              CASE WHEN ref.sale_number IS NOT NULL THEN 'V-' || LPAD(ref.sale_number::text,4,'0') ELSE NULL END AS sale_reference,
              s.title AS sale_title
       FROM mazadtn.sale_registrations sr
       LEFT JOIN mazadtn.sales s ON s.id = sr.sale_id
       LEFT JOIN mazadtn.sale_references ref ON ref.sale_id = sr.sale_id
       WHERE sr.caution_forfeited = true
       ORDER BY sr.caution_forfeited_at DESC NULLS LAST
       LIMIT 500`,
    ));

    return {
      overdue,
      defaults,
      suspendedBuyers,
      forfeitedCautions,
      counts: {
        overdue: overdue.length,
        defaults: defaults.length,
        suspendedBuyers: suspendedBuyers.length,
        forfeitedCautions: forfeitedCautions.length,
      },
    };
  }
}
