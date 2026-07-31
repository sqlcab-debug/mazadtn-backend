import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import * as crypto from 'crypto';
import type { GrowthDomainMessage } from '../../../common/growth-events';
import { GROWTH_ALERT_MATCHED_CHANNEL, emitGrowthChannel } from '../../../common/growth-events';
import {
  AlertPriority,
  AlertChannel,
  CATALOG_EVENTS,
  EVENT_PRIORITY,
  MatchStatus,
  USER_TARGETED_EVENTS,
  recommendChannel,
} from '../growth-alerts.constants';
import { AlertRuleEngineService, AlertRule, LotContext } from './alert-rule-engine.service';
import { AlertConsentService } from './alert-consent.service';
import { FrequencyCappingService } from './frequency-capping.service';
import { AlertSchedulerService } from './alert-scheduler.service';

interface Candidate {
  userId: string;
  ruleId: string | null;
  priority: AlertPriority;
  channel: AlertChannel;
  reason: string;
  lotId: string | null;
  saleId: string | null;
}

/** Bornes de sécurité anti fan-out (shadow, mais on borne quand même). */
const MAX_LOTS_PER_SALE = 100;
const MAX_ACTIVE_RULES = 2000;
const MAX_FAVORITE_USERS = 500;

/**
 * AlertMatchService — cœur du Smart Alerts Engine (Phase 4).
 *
 * Sur un événement métier (bus neutre), calcule QUI doit être alerté, POURQUOI,
 * PAR QUEL CANAL, avec QUELLE PRIORITÉ, et À QUELLE DATE — puis écrit UNIQUEMENT
 * growth_alert_matches + growth_alert_history + growth_alert_audit. **AUCUN envoi.**
 * Ne lève JAMAIS (tout en try/catch). Idempotent par (event_id, user, rule).
 */
@Injectable()
export class AlertMatchService {
  private readonly logger = new Logger('AlertMatch');
  private readonly stats = {
    events: 0,
    candidates: 0,
    matched: 0,
    blockedConsent: 0,
    blockedFrequency: 0,
    errors: 0,
  };

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly rules: AlertRuleEngineService,
    private readonly consent: AlertConsentService,
    private readonly frequency: FrequencyCappingService,
    private readonly scheduler: AlertSchedulerService,
    // G1.3 — bus neutre pour signaler les matches à l'activation reco (shadow, optionnel)
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  getStats() {
    return { ...this.stats };
  }

  /** Point d'entrée depuis le listener (déjà gaté). */
  async processEvent(msg: GrowthDomainMessage): Promise<void> {
    try {
      if (!msg?.type) return;
      this.stats.events++;
      const priority = EVENT_PRIORITY[msg.type] ?? AlertPriority.P2;
      const eventId = this.eventId(msg);

      let candidates: Candidate[] = [];
      if (USER_TARGETED_EVENTS.has(msg.type)) {
        candidates = this.buildTargetedCandidates(msg, priority);
      } else if (CATALOG_EVENTS.has(msg.type)) {
        candidates = await this.buildCatalogCandidates(msg, priority);
      }

      this.stats.candidates += candidates.length;
      for (const c of candidates) {
        await this.recordMatch(eventId, msg.type, c);
      }
    } catch (e: any) {
      this.stats.errors++;
      this.logger.warn(`processEvent(${msg?.type}) échec (non bloquant): ${e?.message}`);
    }
  }

  /**
   * Recalcul admin (Phase 10) : réévalue les règles contre les lots actifs/à venir.
   * SHADOW + idempotent (dedup par contenu) → relançable sans doublon. Borné.
   */
  async recalculate(limitLots = 200): Promise<{ processedLots: number; matchedDelta: number }> {
    const before = this.stats.matched;
    let processedLots = 0;
    try {
      const lots = await this.ds.query(
        `SELECT id, sale_id FROM mazadtn.lots
         WHERE status IN ('active','upcoming') AND deleted_at IS NULL
         ORDER BY updated_at DESC LIMIT $1`,
        [Math.min(limitLots, 1000)],
      );
      for (const l of lots ?? []) {
        await this.processEvent({
          type: 'lot.activated',
          payload: { lotId: l.id, saleId: l.sale_id },
          userId: null,
        } as GrowthDomainMessage);
        processedLots++;
      }
    } catch (e: any) {
      this.logger.warn(`recalculate échec (non bloquant): ${e?.message}`);
    }
    return { processedLots, matchedDelta: this.stats.matched - before };
  }

  // ─────────────────────── Candidats « ciblés utilisateur » ───────────────────────
  private buildTargetedCandidates(msg: GrowthDomainMessage, priority: AlertPriority): Candidate[] {
    const p = msg.payload ?? {};
    const channel = recommendChannel(priority);
    const mk = (userId: any, reason: string): Candidate[] =>
      userId
        ? [{
            userId: String(userId),
            ruleId: null,
            priority,
            channel,
            reason,
            lotId: (p.lotId as string) ?? null,
            saleId: (p.saleId as string) ?? null,
          }]
        : [];

    switch (msg.type) {
      case 'bid.outbid':
        return mk(p.previousBidderUserId, 'Vous avez été dépassé sur une enchère');
      case 'payment.created':
        return mk(p.winnerUserId, 'Un paiement est à régler');
      case 'payment.overdue':
        return mk(p.winnerUserId, 'Paiement en retard');
      case 'payment.completed':
        return mk(p.winnerUserId, 'Paiement confirmé');
      case 'user.registered':
        return mk(p.userId ?? msg.userId, 'Bienvenue — onboarding');
      case 'user.email_verified':
        return mk(p.userId ?? msg.userId, 'Email vérifié — activation');
      case 'user_alert.matched':
        return mk(p.userId ?? msg.userId, 'Des lots correspondent à votre alerte');
      default:
        return [];
    }
  }

  // ─────────────────────── Candidats « catalogue » (règles) ───────────────────────
  private async buildCatalogCandidates(msg: GrowthDomainMessage, priority: AlertPriority): Promise<Candidate[]> {
    const p = msg.payload ?? {};
    const contexts = await this.resolveContexts(p);
    if (!contexts.length) return [];

    const candidates: Candidate[] = [];
    const seen = new Set<string>(); // dedup (userId|ruleId)

    // 1) Règles à base d'attributs de lot.
    const activeRules = await this.loadActiveLotRules();
    for (const rule of activeRules) {
      for (const ctx of contexts) {
        const { matched, reasons } = this.rules.evaluate(rule, ctx);
        if (matched) {
          const k = `${rule.user_id}|${rule.id}`;
          if (!seen.has(k)) {
            seen.add(k);
            candidates.push({
              userId: rule.user_id,
              ruleId: rule.id,
              priority: (rule.priority as AlertPriority) || priority,
              channel: (rule.channel as AlertChannel) || recommendChannel(priority),
              reason: `Règle satisfaite : ${reasons.join(', ')}`,
              lotId: ctx.lotId ?? null,
              saleId: ctx.saleId ?? (p.saleId as string) ?? null,
            });
          }
          break; // une seule correspondance par (user,rule) et par événement
        }
      }
    }

    // 2) Favoris : utilisateurs ayant mis un lot de l'événement en favori (best-effort).
    for (const ctx of contexts) {
      if (!ctx.lotId) continue;
      const favUsers = await this.favoriteUsers(ctx.lotId);
      for (const uid of favUsers) {
        const k = `${uid}|fav`;
        if (!seen.has(k)) {
          seen.add(k);
          candidates.push({
            userId: uid,
            ruleId: null,
            priority,
            channel: recommendChannel(priority),
            reason: 'Lot en favori mis à jour',
            lotId: ctx.lotId,
            saleId: ctx.saleId ?? null,
          });
        }
      }
    }

    return candidates;
  }

  /** Résout le(s) contexte(s) de lot d'un événement catalogue. */
  private async resolveContexts(payload: Record<string, unknown>): Promise<LotContext[]> {
    const lotId = payload.lotId as string | undefined;
    const saleId = payload.saleId as string | undefined;
    if (lotId) {
      const ctx = await this.lotContext(lotId);
      return ctx ? [ctx] : [];
    }
    if (saleId) return await this.saleLotContexts(saleId);
    return [];
  }

  private mapLotRow(r: any): LotContext {
    return {
      lotId: r.id,
      saleId: r.sale_id,
      categoryId: r.category_id,
      brand: null, // pas de colonne dédiée (enrichissement catalogue futur)
      model: null,
      city: r.location_governorate || r.location_city || null,
      price: r.current_price != null ? Number(r.current_price) : r.starting_price != null ? Number(r.starting_price) : null,
      sellerId: r.seller_id,
      bailiffId: null, // résolu via legal_reviews (hors périmètre shadow initial)
      saleType: r.sale_type ?? null,
      status: r.status ?? null,
      title: r.title ?? null,
      description: r.description ?? null,
      startsAt: r.starts_at ? new Date(r.starts_at).toISOString() : null,
      endsAt: r.ends_at ? new Date(r.ends_at).toISOString() : null,
    };
  }

  private async lotContext(lotId: string): Promise<LotContext | null> {
    try {
      const rows = await this.ds.query(
        `SELECT l.id, l.category_id, l.seller_id, l.location_city, l.location_governorate,
                l.current_price, l.starting_price, l.status, l.title, l.description,
                l.sale_id, l.starts_at, l.ends_at, s.sale_type
         FROM mazadtn.lots l
         LEFT JOIN mazadtn.sales s ON s.id = l.sale_id
         WHERE l.id = $1 LIMIT 1`,
        [lotId],
      );
      return rows?.[0] ? this.mapLotRow(rows[0]) : null;
    } catch {
      return null;
    }
  }

  private async saleLotContexts(saleId: string): Promise<LotContext[]> {
    try {
      const rows = await this.ds.query(
        `SELECT l.id, l.category_id, l.seller_id, l.location_city, l.location_governorate,
                l.current_price, l.starting_price, l.status, l.title, l.description,
                l.sale_id, l.starts_at, l.ends_at, s.sale_type
         FROM mazadtn.lots l
         LEFT JOIN mazadtn.sales s ON s.id = l.sale_id
         WHERE l.sale_id = $1 AND l.deleted_at IS NULL
         LIMIT ${MAX_LOTS_PER_SALE}`,
        [saleId],
      );
      return (rows ?? []).map((r: any) => this.mapLotRow(r));
    } catch {
      return [];
    }
  }

  private async loadActiveLotRules(): Promise<AlertRule[]> {
    try {
      const rows = await this.ds.query(
        `SELECT id, user_id, rule_type, config, channel, priority, is_active
         FROM mazadtn.growth_alert_rules
         WHERE is_active = true AND rule_type = ANY($1)
         LIMIT ${MAX_ACTIVE_RULES}`,
        [AlertRuleEngineService.LOT_ATTRIBUTE_TYPES],
      );
      return (rows ?? []).map((r: any) => ({
        ...r,
        config: typeof r.config === 'string' ? JSON.parse(r.config) : r.config ?? {},
      }));
    } catch {
      return [];
    }
  }

  private async favoriteUsers(lotId: string): Promise<string[]> {
    // Table `favorites` non modélisée : requête best-effort, no-op si absente.
    try {
      const rows = await this.ds.query(
        `SELECT DISTINCT user_id FROM mazadtn.favorites WHERE lot_id = $1 LIMIT ${MAX_FAVORITE_USERS}`,
        [lotId],
      );
      return (rows ?? []).map((r: any) => String(r.user_id)).filter(Boolean);
    } catch {
      return [];
    }
  }

  // ─────────────────────── Écriture SHADOW d'un match ───────────────────────
  private async recordMatch(eventId: string, eventType: string, c: Candidate): Promise<void> {
    try {
      // 0) Idempotence D'ABORD : un même (event_id, user, rule) ne crée qu'un match
      // et ne re-consomme AUCUNE fréquence (indispensable pour un recalculate rejouable).
      // Robuste sans dépendre de l'inférence ON CONFLICT sur index partiel à expression ;
      // l'index unique reste un filet de sécurité (course concurrente rare).
      const dup = await this.ds.query(
        `SELECT id FROM mazadtn.growth_alert_matches
         WHERE event_id=$1 AND user_id=$2
           AND COALESCE(rule_id,'00000000-0000-0000-0000-000000000000'::uuid)=COALESCE($3::uuid,'00000000-0000-0000-0000-000000000000'::uuid)
         LIMIT 1`,
        [eventId, c.userId, c.ruleId],
      );
      if (dup?.length) return; // déjà calculé → idempotent, aucun effet

      const now = new Date();
      const consent = await this.consent.check(c.userId, c.channel);
      let status: MatchStatus;
      let blockReason: string | null = null;

      if (!consent.allowed) {
        status = MatchStatus.BLOCKED_CONSENT;
        blockReason = consent.reason;
        this.stats.blockedConsent++;
      } else {
        const freq = await this.frequency.check(c.userId, now);
        if (!freq.allowed) {
          status = MatchStatus.BLOCKED_FREQUENCY;
          blockReason = `frequency:${freq.exceeded.join(',')}`;
          this.stats.blockedFrequency++;
        } else {
          status = MatchStatus.MATCHED;
          await this.frequency.increment(c.userId, now);
          this.stats.matched++;
        }
      }

      const scheduledAt = this.scheduler.computeScheduledAt(c.priority, now);
      const reason = blockReason ? `${c.reason} [bloqué: ${blockReason}]` : c.reason;

      const inserted = await this.ds.query(
        `INSERT INTO mazadtn.growth_alert_matches
           (event_id, event_type, user_id, rule_id, priority, channel, status, reason, lot_id, sale_id, scheduled_at, shadow)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true)
         RETURNING id`,
        [eventId, eventType, c.userId, c.ruleId, c.priority, c.channel, status, reason, c.lotId, c.saleId, scheduledAt.toISOString()],
      );
      const matchId = inserted?.[0]?.id ?? null;

      if (matchId) {
        await this.ds.query(
          `INSERT INTO mazadtn.growth_alert_history (user_id, match_id, event_type, priority, channel, status)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [c.userId, matchId, eventType, c.priority, c.channel, status],
        );
        await this.ds.query(
          `INSERT INTO mazadtn.growth_alert_audit (action, actor_id, target, details)
           VALUES ('alert_match_computed', $1, $2, $3)`,
          [c.userId, eventType, JSON.stringify({ matchId, status, priority: c.priority, channel: c.channel, scheduledAt: scheduledAt.toISOString(), ruleId: c.ruleId })],
        );
        // ── G1.3 — Signal neutre vers l'activation reco (SHADOW, fire-and-forget) ──
        // Ne modifie NI l'alerte, NI l'envoi (il n'y en a pas). Le consommateur est gaté.
        emitGrowthChannel(this.eventEmitter, GROWTH_ALERT_MATCHED_CHANNEL, {
          userId: c.userId, lotId: c.lotId, saleId: c.saleId, matchId, ruleId: c.ruleId,
          priority: c.priority, eventType,
        });
      }
    } catch (e: any) {
      this.stats.errors++;
      this.logger.warn(`recordMatch(${eventType}) échec (non bloquant): ${e?.message}`);
    }
  }

  /** Identifiant d'événement pour l'idempotence (corrélation sinon empreinte contenu). */
  private eventId(msg: GrowthDomainMessage): string {
    if (msg.correlationId) return String(msg.correlationId).slice(0, 80);
    const basis = `${msg.type}|${JSON.stringify(msg.payload ?? {})}|${msg.userId ?? ''}`;
    return crypto.createHash('sha256').update(basis).digest('hex').slice(0, 40);
  }
}
