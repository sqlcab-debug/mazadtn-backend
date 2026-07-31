import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { EmailService } from '../email/email.service';
import { UserAlertsService } from '../user-alerts/user-alerts.service';
import { BidsGateway } from '../bids/bids.gateway';
import { PaymentsService } from '../payments/payments.service';
import {
  lotCloseUpdateSql,
  lotCloseSyncEndsAtEnabled,
  extractClosedSaleIds,
} from './lot-close.util';
import { isReserveMet } from '../../common/reserve.util';
import { addBusinessDays, PAYMENT_DEADLINE_BUSINESS_DAYS } from '../../common/business-days.util';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { emitGrowth } from '../../common/growth-events';
import { BankingConfigService } from '../banking-configuration/banking-config.service';
import { BankingConfigurationService } from '../banking-configuration/banking-configuration.service';

@Injectable()
export class SalesCron {
  private readonly logger = new Logger(SalesCron.name);

  constructor(
    private dataSource: DataSource,
    private emailService: EmailService,
    private userAlertsService: UserAlertsService,
    private readonly bidsGateway: BidsGateway,
    private readonly paymentsService: PaymentsService,
    // G1.0 — bus neutre Growth (fire-and-forget, optionnel)
    @Optional()
    private readonly eventEmitter?: EventEmitter2,
    // Banking Configuration Center — flags + résolution du snapshot bancaire (optionnels)
    @Optional()
    private readonly bankingFlags?: BankingConfigService,
    @Optional()
    private readonly bankingConfig?: BankingConfigurationService,
  ) {}

  // ── Auto-activation des ventes (toutes les 30 s) ───────────────────────────
  //
  // FIX CRITIQUE 2026-05-23 (Process Check audit #1) :
  //  - Avant : status IN ('draft', 'upcoming') → un draft pouvait s'auto-activer
  //    SANS validation supervisor ni huissier (bypass workflow juridique complet).
  //  - Après : seul 'upcoming' s'auto-active. 'upcoming' = statut explicitement
  //    posé par le superviseur via PATCH /sales/:id/upcoming après validation,
  //    donc workflow respecté.
  //
  //  Ventes en 'legal_review', 'pending', 'preparation' restent inchangées —
  //  c'est l'utilisateur (huissier/superviseur) qui doit les faire transiter
  //  manuellement via les endpoints dédiés.

  @Cron('*/30 * * * * *')
  async autoActivateSales() {
    // ── 1. Activer les ventes 'upcoming' dont starts_at est atteint → 'active' ──
    // FIX FUSEAU 2026-07-22 : `starts_at`/`ends_at` sont des `timestamp SANS
    // fuseau`, écrits/lus par l'app en heure locale (backend TZ=Africa/Tunis).
    // La session Postgres étant en UTC, `starts_at <= NOW()` interprétait la
    // valeur naïve comme UTC → activation ~1 h APRÈS l'heure locale voulue, et
    // affichage « terminées » transitoire côté acheteur. On interprète donc la
    // date naïve en Africa/Tunis (comme le reste de l'app : garde d'enchères +
    // frontend), pour que le cron s'aligne sur l'heure locale saisie.
    const activatedResult: any = await this.dataSource.query(`
      UPDATE mazadtn.sales s
         SET status = 'active', updated_at = NOW()
       WHERE s.status = 'upcoming'
         AND (s.starts_at AT TIME ZONE 'Africa/Tunis') <= NOW()
         AND s.deleted_at IS NULL
         AND EXISTS (
           SELECT 1 FROM mazadtn.lots l
            WHERE l.sale_id = s.id AND l.deleted_at IS NULL
         )
      RETURNING id
    `);

    // `UPDATE ... RETURNING` renvoie un TUPLE [rows, count] via DataSource.query
    // (cf. note F0.8J dans autoCloseSales) → démêlé par extractClosedSaleIds.
    const activatedIds: string[] = extractClosedSaleIds(activatedResult);

    // ── 2. CASCADE aux lots des ventes qu'on vient d'activer (Cause 2) ─────────
    // FIX 2026-07-04 : autoActivateSales ne mettait à jour QUE la table `sales`.
    // Les lots non terminaux restaient en preparation/draft/upcoming → INVISIBLES
    // au catalogue (findActive n'affiche que active/published/upcoming) ET
    // non-enchérissables (bids exigent status='active'). On aligne les lots sur
    // leur vente devenue active. Le garde `starts_at` côté bids gère l'ouverture.
    if (activatedIds.length > 0) {
      // ── PALIER 3.0.3 Inc.1b — GEL FINANCIER À LA PUBLICATION (gaté, OFF par défaut) ──
      // Quand COMMISSION_FREEZE_ENFORCED est actif : avant de rendre les lots enchérissables,
      // on FIGE les conditions financières (taux vendeur V2 par catégorie) de chaque vente.
      // Fail-closed : si le gel d'une vente échoue, la vente est REMISE en 'upcoming' (ses lots
      // ne sont PAS cascadés → non enchérissable) plutôt que d'aller live sans conditions figées.
      // Flag OFF (prod actuelle) → `effectiveActivatedIds === activatedIds`, comportement inchangé.
      const freezeEnforced = this.paymentsService?.freezeEnforced?.() === true;
      let effectiveActivatedIds = activatedIds;
      if (freezeEnforced && typeof this.paymentsService?.freezeSalePublication === 'function') {
        effectiveActivatedIds = [];
        for (const saleId of activatedIds) {
          try {
            await this.dataSource.transaction(async (m) => {
              await this.paymentsService.freezeSalePublication(saleId, m);
            });
            effectiveActivatedIds.push(saleId);
          } catch (e: any) {
            await this.dataSource
              .query(`UPDATE mazadtn.sales SET status = 'upcoming', updated_at = NOW() WHERE id = $1`, [saleId])
              .catch(() => {});
            this.logger.error(
              `[AutoActivate][FREEZE][CRITICAL] vente ${saleId} — gel financier échoué → activation ANNULÉE (reste upcoming) : ${e?.message}`,
            );
          }
        }
      }

      if (effectiveActivatedIds.length > 0) {
        const cascaded: any = await this.dataSource.query(
          `UPDATE mazadtn.lots
              SET status = 'active', updated_at = NOW()
            WHERE sale_id = ANY($1::uuid[])
              AND deleted_at IS NULL
              AND status NOT IN ('sold', 'unsold', 'closed', 'cancelled', 'rejected')
            RETURNING id`,
          [effectiveActivatedIds],
        );
        this.logger.log(
          `[AutoActivate] ${effectiveActivatedIds.length} vente(s) activée(s) + lots cascadés : ${effectiveActivatedIds.join(', ')}`,
        );

        // ── G1.0 — Événements Growth (SHADOW, fire-and-forget) ──
        for (const saleId of effectiveActivatedIds) {
          emitGrowth(this.eventEmitter, 'sale.activated', { saleId, via: 'cron' }, null);
        }
        const activatedLotIds: string[] = extractClosedSaleIds(cascaded);
        for (const lotId of activatedLotIds) {
          emitGrowth(this.eventEmitter, 'lot.activated', { lotId, via: 'cron' }, null);
        }
      }
    }

    // ── 3. RÉCONCILIATION des ventes 'upcoming' (Cause 1) ─────────────────────
    // Invariant plateforme (cf. LotsService.create : « lots always mirror their
    // sale's status ») : une vente publiée « À venir » DOIT exposer ses lots
    // (badge À venir + compte à rebours). Un lot resté en preparation/draft sur
    // une vente 'upcoming' — ajouté avant que create() n'hérite du statut, ou
    // publication historique sans cascade — est INVISIBLE au catalogue. On le
    // repasse en 'upcoming' : visible immédiatement, enchères toujours fermées
    // jusqu'à starts_at (garde côté bids). Auto-corrige sans intervention.
    await this.dataSource.query(
      `UPDATE mazadtn.lots l
          SET status = 'upcoming', updated_at = NOW()
         FROM mazadtn.sales s
        WHERE l.sale_id = s.id
          AND s.status = 'upcoming'
          AND s.deleted_at IS NULL
          AND l.deleted_at IS NULL
          AND l.status IN ('preparation', 'draft')`,
    );
  }

  // ── Auto-clôture des ventes dont endsAt est dépassée (toutes les 30 s) ────

  @Cron('*/30 * * * * *')
  async autoCloseSales() {
    try {
      // 1. Clôturer les ventes actives dont la date de fin est dépassée
      const closedResult: any = await this.dataSource.query(`
        UPDATE mazadtn.sales
        SET status = 'closed', updated_at = NOW()
        WHERE status = 'active'
          AND ends_at IS NOT NULL
          AND (ends_at AT TIME ZONE 'Africa/Tunis') <= NOW()  -- FIX FUSEAU : date naïve en heure locale
          AND deleted_at IS NULL
        RETURNING id
      `);

      // F0.8J — CORRECTIF P1. `DataSource.query()` renvoie, pour un
      // `UPDATE ... RETURNING`, un TUPLE `[rows, affectedCount]` — et NON le
      // tableau de lignes (contrairement à un SELECT). L'ancien code traitait
      // `closed` comme les lignes, d'où :
      //   • `closed.length` valait TOUJOURS 2 (longueur du tuple) → log
      //     « 2 vente(s) clôturée(s) :  ,  » (ids vides) à chaque tick de 30 s ;
      //   • `closed.length === 0` jamais vrai → aucun court-circuit ;
      //   • `closed.map(r => r.id)` = [undefined, undefined] → `saleIds` invalides
      //     → la requête des lots ne trouvait RIEN → AUCUN lot n'était adjugé ni
      //     réglé par le cron (settlements/paiements/PV JAMAIS créés automatiquement).
      // Correctif : `extractClosedSaleIds` démêle le tuple et filtre les ids valides.
      const saleIds: string[] = extractClosedSaleIds(closedResult);

      if (saleIds.length === 0) return;

      this.logger.log(
        `[AutoClose] ${saleIds.length} vente(s) clôturée(s) : ${saleIds.join(', ')}`,
      );

      // 1b. Synchroniser la vue vendeur (seller_sales) — sinon la vente reste
      // affichée « Active » côté vendeur (getSellerSales lit seller_sales.status
      // alors que sales.status est déjà 'closed'). Non bloquant.
      await this.dataSource.query(`
        UPDATE mazadtn.seller_sales
        SET status = 'closed', updated_at = NOW()
        WHERE real_sale_id::text = ANY($1::text[])
          AND status NOT IN ('closed', 'cancelled')
      `, [saleIds]).catch(() => {});

      // 2. Récupérer tous les lots non terminaux des ventes clôturées
      const lots: any[] = await this.dataSource.query(`
        SELECT id, title, lot_number, sale_id, bid_count, current_price,
               starting_price, buyer_fee_percent, ends_at, seller_id, reserve_price
        FROM mazadtn.lots
        WHERE sale_id = ANY($1::uuid[])
          AND status NOT IN ('sold', 'unsold')
      `, [saleIds]);

      if (lots.length === 0) return;

      // FIX PRIX DE RÉSERVE — un lot n'est ADJUGÉ que s'il a au moins une
      // enchère ET que la meilleure offre atteint le prix de réserve.
      // Avant : « sold » dès `bid_count > 0` (réserve ignorée) → paiement +
      // mail « gagnant » créés à tort sous la réserve. Désormais :
      //   • enchéri ET réserve atteinte      → sold (adjugé, paiement + mails)
      //   • enchéri MAIS réserve non atteinte → unsold (aucun paiement, mail NEUTRE)
      //   • aucune enchère                    → unsold (comportement historique)
      const bidLots           = lots.filter((l) => Number(l.bid_count) > 0);
      const soldLots          = bidLots.filter((l) => isReserveMet(l.current_price, l.reserve_price));
      const reserveNotMetLots = bidLots.filter((l) => !isReserveMet(l.current_price, l.reserve_price));
      const noBidLots         = lots.filter((l) => Number(l.bid_count) === 0);

      const soldLotIds: string[]   = soldLots.map((l) => l.id);
      const unsoldLotIds: string[] = [...reserveNotMetLots, ...noBidLots].map((l) => l.id);

      if (reserveNotMetLots.length > 0) {
        this.logger.log(
          `[AutoClose] ${reserveNotMetLots.length} lot(s) enchéri(s) NON adjugé(s) — réserve non atteinte : ${reserveNotMetLots.map((l) => l.id).join(', ')}`,
        );
      }

      // Fix « lot adjugé + minuteur actif » : aligner lots.ends_at sur
      // sales.ends_at à la clôture (GATÉ par LOT_CLOSE_SYNC_ENDS_AT, OFF défaut).
      const syncEndsAt = lotCloseSyncEndsAtEnabled();

      // Lots sans enchère → unsold
      if (unsoldLotIds.length > 0) {
        await this.dataSource.query(lotCloseUpdateSql('unsold', syncEndsAt), [
          unsoldLotIds,
        ]);
        this.logger.log(`[AutoClose] ${unsoldLotIds.length} lot(s) → unsold`);
      }

      // Lots avec enchère(s) → sold + paiement + emails + WebSocket
      if (soldLotIds.length > 0) {
        await this.dataSource.query(lotCloseUpdateSql('sold', syncEndsAt), [
          soldLotIds,
        ]);
        this.logger.log(`[AutoClose] ${soldLotIds.length} lot(s) → sold`);
      }

      for (const lot of bidLots) {
        try {
          const reserveMet = isReserveMet(lot.current_price, lot.reserve_price);
          const amount = Number(lot.current_price || lot.starting_price || 0);

          // Récupérer l'enchère gagnante (meilleure offre)
          const bids: any[] = await this.dataSource.query(`
            SELECT id, bidder_user_id, user_name, user_email, amount, status
            FROM mazadtn.bids
            WHERE lot_id = $1
            ORDER BY
              CASE WHEN status = 'winning' THEN 0 ELSE 1 END,
              amount DESC
            LIMIT 1
          `, [lot.id]);

          const winningBid = bids[0] || null;

          // F0.8J — Infos vendeur (UNIQUEMENT pour l'email), best-effort + colonnes
          // corrigées. L'ancienne requête référençait `s.name` / `u.name` (colonnes
          // INEXISTANTES) → elle plantait AVANT `createFromLot` et bloquait toute la
          // chaîne de règlement. Désormais isolée : un échec n'empêche plus le settlement.
          let seller: any = null;
          try {
            const sellerRows: any[] = await this.dataSource.query(`
              SELECT u.email AS seller_email,
                     COALESCE(s.display_name, s.company_name, u.email) AS seller_name
              FROM mazadtn.sellers s
              JOIN mazadtn.users u ON u.id = s.user_id
              WHERE s.id = $1
              LIMIT 1
            `, [lot.seller_id]);
            seller = sellerRows[0] || null;
          } catch (selErr: any) {
            this.logger.warn(`[AutoClose] Lookup vendeur lot ${lot.id} échoué : ${selErr?.message}`);
          }

          // ── RÉSERVE NON ATTEINTE — lot NON adjugé (déjà passé en 'unsold') ──
          // AUCUN paiement/règlement n'est créé. Notifications NEUTRES (pas de
          // félicitation). WebSocket 'unsold' émis par la boucle unsoldLotIds.
          if (!reserveMet) {
            this.logger.log(`[AutoClose] Lot ${lot.id} NON adjugé — réserve non atteinte (meilleure offre ${amount})`);

            if (winningBid?.user_email) {
              this.emailService
                .sendReserveNotMetBuyerEmail({
                  buyerEmail: winningBid.user_email,
                  buyerName:  winningBid.user_name || '',
                  lotTitle:   lot.title,
                  lotId:      lot.id,
                  amount,
                })
                .catch(() => {});
            }
            if (seller?.seller_email) {
              this.emailService
                .sendReserveNotMetSellerEmail({
                  sellerEmail:  seller.seller_email,
                  sellerName:   seller.seller_name || '',
                  lotTitle:     lot.title,
                  lotId:        lot.id,
                  amount,
                  reservePrice: Number(lot.reserve_price) || null,
                })
                .catch(() => {});
            }
            continue; // pas d'adjudication, pas de paiement, pas de mail « gagnant »
          }

          // ── RÉSERVE ATTEINTE (ou aucune réserve) — LOT ADJUGÉ ──
          // F0.8J — Créer le paiement + règlement (settlement) EN PREMIER : chemin
          // CRITIQUE. Isolé (best-effort) pour qu'aucune étape suivante (emails) ne
          // puisse l'empêcher. N'est JAMAIS exécuté sous la réserve (garde ci-dessus).
          let createdPayment: any = null;
          try {
            createdPayment = await this.paymentsService.createFromLot(lot, winningBid);
          } catch (payErr: any) {
            this.logger.error(`[AutoClose] Paiement lot ${lot.id} échoué : ${payErr?.message}`);
          }

          // Email au gagnant
          if (winningBid?.user_email) {
            // Délai de paiement affiché : jours OUVRABLES après la clôture (cohérent
            // avec payments.service.createFromLot). Anciennement 15 j calendaires.
            const deadline = lot.ends_at
              ? addBusinessDays(new Date(lot.ends_at), PAYMENT_DEADLINE_BUSINESS_DAYS)
              : undefined;

            // Banking Configuration Center — quand l'e-mail bancaire est ACTIF (Phase B), la notification
            // gagnant (avec coordonnées) est gérée par l'OUTBOX (enqueue atomique dans createFromLot) +
            // le worker reconcileBankingNotifications (fiable, idempotent). On N'ENVOIE donc PAS l'e-mail
            // en direct ici. Sinon (flag OFF / Phase A) → e-mail gagnant historique INCHANGÉ.
            const bankingEmailActive =
              this.bankingFlags?.isWinnerEmailEnabled?.() === true && !!this.bankingConfig && !!createdPayment?.id;
            if (bankingEmailActive) {
              this.logger.log(`[AutoClose] lot ${lot.id} — e-mail gagnant bancaire délégué à l'outbox (payment ${createdPayment.id})`);
            } else {
              this.emailService
                .sendLotWonEmail({
                  winnerEmail:     winningBid.user_email,
                  winnerName:      winningBid.user_name || '',
                  lotTitle:        lot.title,
                  lotId:           lot.id,
                  amount,
                  paymentDeadline: deadline,
                })
                .then(() => this.logger.log(`[AutoClose] Email gagnant envoyé → ${winningBid.user_email} (lot ${lot.id})`))
                .catch(() => {});
            }
          }

          // Email au vendeur (fire-and-forget)
          if (seller?.seller_email) {
            this.emailService
              .sendSellerLotSoldEmail({
                sellerEmail: seller.seller_email,
                sellerName:  seller.seller_name || '',
                lotTitle:    lot.title,
                lotId:       lot.id,
                amount,
                winnerName:  winningBid?.user_name || 'Acheteur',
              })
              .then(() => this.logger.log(`[AutoClose] Email vendeur envoyé → ${seller.seller_email} (lot ${lot.id})`))
              .catch(() => {});
          }

          // Émettre WebSocket lot_closed
          this.bidsGateway.emitLotClosed(lot.id, {
            lotId:      lot.id,
            status:     'sold',
            finalPrice: amount,
            winner:     winningBid
              ? { name: winningBid.user_name, email: winningBid.user_email }
              : null,
          });

        } catch (lotErr: any) {
          this.logger.error(`[AutoClose] Erreur traitement lot ${lot.id} : ${lotErr?.message}`);
        }
      }

      // WebSocket pour les lots unsold (aucune enchère OU réserve non atteinte)
      for (const lotId of unsoldLotIds) {
        this.bidsGateway.emitLotClosed(lotId, { lotId, status: 'unsold', finalPrice: null, winner: null });
      }

    } catch (err: any) {
      this.logger.error(`[AutoClose] Erreur : ${err?.message}`);
    }
  }

  // ── Filet de sécurité : re-statuer les lots ORPHELINS (toutes les 30 s) ───
  // Cas : lot resté 'active'/'upcoming' alors que son enchère est terminée
  // (ends_at dépassé) — typiquement des lots dont la vente a été clôturée AVANT
  // le correctif F0.8J (jamais transitionnés), que `autoCloseSales` ne reprend
  // plus (il ne traite que les lots des ventes qu'il ferme dans le même tick).
  // Symptômes : badge « En cours » alors que l'enchère est clôturée, et lot
  // proposé à tort dans les emails d'alerte.
  // Corrige le STATUT seulement (sold si enchère ET réserve atteinte, sinon
  // unsold) — PAS de paiement/email (le règlement éventuel relève de la clôture
  // de vente). La condition de réserve reproduit `isReserveMet` en SQL : pas de
  // réserve (null / <= 0) → réputée atteinte ; sinon current_price >= reserve.
  // Ainsi l'invariant « status='sold' ⟹ réserve atteinte » vaut aussi ici.
  @Cron('*/30 * * * * *')
  async closeOrphanLots() {
    try {
      const res: any = await this.dataSource.query(`
        UPDATE mazadtn.lots
        SET status = CASE
              WHEN COALESCE(bid_count, 0) > 0
               AND ( reserve_price IS NULL
                     OR reserve_price::numeric <= 0
                     OR current_price::numeric >= reserve_price::numeric )
              THEN 'sold'
              ELSE 'unsold'
            END,
            updated_at = NOW()
        WHERE status IN ('active', 'upcoming')
          AND ends_at IS NOT NULL
          AND (ends_at AT TIME ZONE 'Africa/Tunis') <= NOW()  -- FIX FUSEAU : date naïve en heure locale
          AND deleted_at IS NULL
        RETURNING id
      `);
      const ids = extractClosedSaleIds(res);
      if (ids.length > 0) {
        this.logger.log(`[OrphanClose] ${ids.length} lot(s) terminé(s) re-statué(s) sold/unsold`);
      }
    } catch (err: any) {
      this.logger.error(`[OrphanClose] Erreur : ${err?.message}`);
    }
  }

  // ── Réconciliation paiements ─────────────────────────────────────────────
  // Garantit l'invariant « tout lot adjugé (sold, réserve atteinte) possède une
  // ligne de paiement », quel que soit le CHEMIN de clôture. `autoCloseSales`
  // crée le paiement à la clôture de vente, mais `closeOrphanLots` (lot fini
  // avant sa vente) passe le lot à 'sold' SANS paiement → ces lots restaient
  // invisibles dans « Gestion des paiements ». Ce filet idempotent les rattrape
  // (syncFromSoldLots ignore les lots déjà payés et isole les échecs par lot).
  @Cron('0 */5 * * * *')
  async reconcileSoldLotPayments() {
    try {
      const { created, failed } = await this.paymentsService.syncFromSoldLots();
      if (created > 0 || failed > 0) {
        this.logger.log(`[PaymentReconcile] ${created} paiement(s) créé(s), ${failed} en échec`);
      }
    } catch (err: any) {
      this.logger.error(`[PaymentReconcile] Erreur : ${err?.message}`);
    }
  }

  // ── Banking Configuration Center — worker OUTBOX (notification bancaire gagnant) ──────────
  // Fiabilité/reprise : traite les notifications PENDING/RETRY (enqueue atomique à createFromLot).
  // Idempotent (claim SKIP LOCKED → PROCESSING ; markSent → COMPLETED), fail-closed (aucun e-mail
  // sans snapshot complet), backoff. Inerte tant que BANKING_WINNER_EMAIL_ENABLED=false (Phase A).
  @Cron('30 * * * * *')
  async reconcileBankingNotifications() {
    if (!this.bankingConfig || this.bankingFlags?.isWinnerEmailEnabled?.() !== true) return;
    try {
      const rows = await this.bankingConfig.claimPendingNotifications(20);
      for (const row of rows) {
        try {
          const p = (await this.dataSource.query(
            `SELECT p.id, p.lot_id, p.winner_email, p.winner_name, p.lot_title, p.lot_number,
                    p.adjudication_price, p.total_amount, p.payment_deadline, l.sale_id::text sale_id
               FROM mazadtn.payments p
               LEFT JOIN mazadtn.lots l ON l.id::text = p.lot_id::text
              WHERE p.id = $1`, [row.paymentId]))[0];
          if (!p) { await this.bankingConfig.markNotificationRetryOrFail(row, 'PAYMENT_NOT_FOUND'); continue; }

          // Assure le snapshot (idempotent). Absent = config bancaire manquante → RETRY (fail-closed).
          const snap = await this.bankingConfig.createSnapshotForPayment({
            paymentId: row.paymentId, lotId: row.lotId,
            reference: {
              saleNumber: p.sale_id ?? null, lotNumber: p.lot_number ?? null, lotId: row.lotId,
              buyerId: row.winnerUserId, winnerId: row.winnerUserId, paymentId: row.paymentId,
              year: new Date().getUTCFullYear(),
            },
            paymentDueAt: p.payment_deadline ?? null,
          });
          if (!snap) { await this.bankingConfig.markNotificationRetryOrFail(row, 'BANKING_SNAPSHOT_MISSING'); continue; }
          if (!p.winner_email) { await this.bankingConfig.markNotificationSent(row.id); continue; }

          const res = await this.emailService.sendLotWonEmail({
            winnerEmail: p.winner_email, winnerName: p.winner_name || '', lotTitle: p.lot_title || '',
            lotId: row.lotId || '', amount: Number(p.adjudication_price || p.total_amount || 0),
            paymentDeadline: p.payment_deadline ?? undefined,
            bilingual: this.bankingFlags?.isBilingualEnabled?.() === true,
            banking: {
              lotNumber: p.lot_number ?? null, saleNumber: p.sale_id ?? null,
              beneficiaryName: snap.beneficiaryName, bankName: snap.bankName, bankBranch: snap.bankBranch,
              iban: snap.iban, bicSwift: snap.bicSwift, bankAddress: snap.bankAddress, currency: snap.currencyCode,
              accountReference: snap.accountReference, accountingEmail: snap.accountingEmail, accountingPhone: snap.accountingPhone,
              paymentInstructions: snap.paymentInstructions, proofUploadInstructions: snap.proofUploadInstructions,
              paymentDueAt: snap.paymentDueAt ?? p.payment_deadline ?? null,
              buyerPortalUrl: `${process.env.FRONTEND_URL || 'https://www.mazadtn.com'}/mes-achats`,
            },
          });
          if (res?.success) {
            await this.bankingConfig.markNotificationSent(row.id);
            this.logger.log(`[BankingReconcile] e-mail bancaire envoyé (payment ${row.paymentId})`);
          } else {
            await this.bankingConfig.markNotificationRetryOrFail(row, 'EMAIL_SEND_FAILED');
          }
        } catch (e: any) {
          await this.bankingConfig.markNotificationRetryOrFail(row, 'PROCESSING_ERROR').catch(() => {});
          this.logger.error(`[BankingReconcile] payment ${row.paymentId} : ${e?.message}`);
        }
      }
    } catch (err: any) {
      this.logger.error(`[BankingReconcile] Erreur : ${err?.message}`);
    }
  }

  // ── Email de demande d'avis J+2 (chaque matin à 09h00 UTC) ───────────────

  @Cron('0 9 * * *')
  async sendReviewRequestEmails() {
    this.logger.log('Running J+2 seller review email job...');

    try {
      // Payments paid 46–50h ago with no existing review for this lot+buyer
      // FIX 2026-07-24 : ce cron échouait CHAQUE jour à 09h00
      // (« operator does not exist: uuid = character varying ») → aucun e-mail J+2 envoyé.
      // Causes : (1) `s.name` n'existe pas (colonne = display_name) ; (2/3/4) jointures uuid=varchar
      // (lots.id/seller_reviews.* en uuid vs payments.lot_id / winner_user_id en varchar).
      // On aligne par cast ::text (cf. l'autre requête du fichier qui le faisait déjà).
      const rows = await this.dataSource.query(`
        SELECT
          p.id            AS payment_id,
          p.lot_id,
          p.winner_user_id,
          p.winner_email,
          p.winner_name,
          p.lot_title,
          COALESCE(s.company_name, s.display_name, 'Vendeur') AS seller_name
        FROM mazadtn.payments p
        LEFT JOIN mazadtn.lots    l ON l.id::text = p.lot_id
        LEFT JOIN mazadtn.sellers s ON s.id = l.seller_id
        WHERE p.status = 'paid'
          AND p.paid_at BETWEEN NOW() - INTERVAL '50 hours' AND NOW() - INTERVAL '46 hours'
          AND p.winner_email IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM mazadtn.seller_reviews sr
            WHERE sr.lot_id::text = p.lot_id
              AND sr.buyer_user_id::text = p.winner_user_id
          )
        LIMIT 100
      `);

      this.logger.log(`J+2 review emails: ${rows.length} eligible`);

      for (const row of rows) {
        try {
          await this.emailService.sendSellerReviewRequestEmail({
            buyerEmail:  row.winner_email,
            buyerName:   row.winner_name || '',
            lotTitle:    row.lot_title || 'Lot remporté',
            lotId:       row.lot_id,
            sellerName:  row.seller_name || 'Vendeur',
            paymentId:   row.payment_id,
          });
        } catch (err: any) {
          this.logger.warn(
            `Review email failed for payment ${row.payment_id}: ${err?.message}`,
          );
        }
      }

      this.logger.log('J+2 review email job done.');
    } catch (err: any) {
      this.logger.error(`J+2 cron error: ${err?.message}`);
    }
  }

  // ── Alertes acheteurs — tous les jours à 8h00 UTC ─────────────────────────
  @Cron('0 8 * * *')
  async processUserAlerts() {
    try {
      await this.userAlertsService.processAlerts();
    } catch (err: any) {
      this.logger.error(`User alerts cron error: ${err?.message}`);
    }
  }

  // ── Traitement du non-paiement (Phase 1) — tous les jours à 10h00 UTC ──────
  //
  // (a) Passage automatique en `overdue` des paiements échus (branche
  //     autoMarkOverdue, jusqu'ici jamais appelée) — flag PAYMENT_OVERDUE_CRON_ENABLED.
  // (b) Relances automatiques cadence J0/J+2/J+4 après échéance — flag
  //     PAYMENT_AUTO_RELANCE_ENABLED (idempotent : ≤1 relance/jour/paiement, plafond 3).
  //
  // 100 % ADDITIF et INERTE tant que les deux flags sont OFF (défaut). Best-effort :
  // une erreur d'un bloc n'empêche pas l'autre ni les autres crons.
  @Cron('0 10 * * *')
  async processOverduePayments() {
    const flagOn = (v?: string) =>
      String(v || '').trim().toLowerCase() === 'true';

    if (flagOn(process.env.PAYMENT_OVERDUE_CRON_ENABLED)) {
      try {
        const n = await this.paymentsService.autoMarkOverdue();
        if (n > 0) this.logger.log(`[dunning] ${n} paiement(s) passés en overdue`);
      } catch (err: any) {
        this.logger.error(`[dunning] autoMarkOverdue: ${err?.message}`);
      }
    }

    // Phase 2/3 — défaut définitif AVANT les relances (un paiement en défaut est annulé
    // et ne doit donc plus être relancé). Flag PAYMENT_DEFAULT_ENABLED. Sanctions Phase 3
    // sous-gatées indépendamment : forfait caution + suspension compte (OFF par défaut).
    if (flagOn(process.env.PAYMENT_DEFAULT_ENABLED)) {
      try {
        const d = await this.paymentsService.processDefaultedPayments({
          forfeitCaution: flagOn(process.env.CAUTION_FORFEIT_ON_DEFAULT_ENABLED),
          suspendBuyer: flagOn(process.env.BUYER_SUSPEND_ON_DEFAULT_ENABLED),
        });
        if (d.defaulted > 0) {
          this.logger.log(
            `[dunning] ${d.defaulted} défaut(s), ${d.lotsReturned} lot(s) rendus, ` +
              `${d.cautionsForfeited} caution(s) forfaite(s), ${d.buyersSuspended} compte(s) suspendu(s)`,
          );
        }
      } catch (err: any) {
        this.logger.error(`[dunning] processDefaultedPayments: ${err?.message}`);
      }
    }

    if (flagOn(process.env.PAYMENT_AUTO_RELANCE_ENABLED)) {
      try {
        const r = await this.paymentsService.autoSendDunningRelances();
        if (r.sent > 0) {
          this.logger.log(`[dunning] ${r.sent}/${r.considered} relance(s) automatique(s) envoyée(s)`);
        }
      } catch (err: any) {
        this.logger.error(`[dunning] autoSendDunningRelances: ${err?.message}`);
      }
    }
  }
}
