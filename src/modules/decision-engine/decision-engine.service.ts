import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { GrowthConfigService } from '../growth-foundations/config/growth-config.service';
import { emitGrowth } from '../../common/growth-events';
import { DecisionInputs, Grade, Freshness } from './decision.types';
import { evaluate } from './rule-engine';
import { stableFingerprint } from './decision-fingerprint';
import { recommendChannels } from './channel-recommendation';
import { recommendBudget } from './budget-recommendation';
import { buildSafeLotContext } from '../ai-provider/ai-input-sanitizer';
import { computeReadiness } from '../marketing-content/marketing-readiness';
import { CampaignManagerService } from '../campaign-manager/campaign-manager.service';

@Injectable()
export class DecisionEngineService {
  private readonly logger = new Logger('DecisionEngine');

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly events: EventEmitter2,
    private readonly campaigns: CampaignManagerService,
  ) {}

  private async assertEnabled() {
    if (!(await this.config.isDecisionEngineEnabled())) {
      throw new ForbiddenException('Decision Engine désactivé (growth.decisionEngine.enabled=false).');
    }
  }
  private audit(action: string, entityId: string | null, actorId?: string, details?: any) {
    this.ds.query(`INSERT INTO mazadtn.growth_decision_audit (action, entity_id, actor_id, details) VALUES ($1,$2,$3,$4::jsonb)`,
      [action, entityId, actorId ?? null, JSON.stringify(details ?? {})]).catch(() => undefined);
    emitGrowth(this.events, `decision.${action}`, { entityId }, actorId ?? null);
  }

  /** Collecteurs de signaux (lecture seule, tolérants). Aucune PII. */
  private async collectInputs(lotId: string): Promise<DecisionInputs | null> {
    const rows = await this.ds.query(
      `SELECT l.title, l.description, l.category_id, l.seller_id, l.location_city, l.location_governorate,
              l.starting_price, l.reserve_price, l.starts_at AS lot_start, l.ends_at AS lot_end,
              l.view_count, l.bid_count, l.status AS lot_status, l.sale_id,
              c.name_fr AS category, s.seller_type,
              sa.starts_at AS sale_start, sa.ends_at AS sale_end, sa.status AS sale_status,
              (SELECT COUNT(*) FROM mazadtn.lot_photos p WHERE p.lot_id=l.id) AS image_count,
              (SELECT COUNT(*) FROM mazadtn.lot_favorites f WHERE f.lot_id=l.id AND f.deleted_at IS NULL) AS favorites,
              (SELECT COUNT(DISTINCT b.bidder_user_id) FROM mazadtn.bids b WHERE b.lot_id=l.id) AS bidders
       FROM mazadtn.lots l
       LEFT JOIN mazadtn.categories c ON c.id=l.category_id
       LEFT JOIN mazadtn.sellers s ON s.id=l.seller_id
       LEFT JOIN mazadtn.sales sa ON sa.id=l.sale_id
       WHERE l.id=$1 AND l.deleted_at IS NULL LIMIT 1`, [lotId],
    ).catch(() => []);
    if (!rows.length) return null;
    const r = rows[0];
    // Readiness (réutilise Phase 1, déterministe)
    const ctx = buildSafeLotContext({
      title: r.title, description: r.description, category: r.category, startingPrice: r.starting_price,
      reservePrice: r.reserve_price, locationCity: r.location_city, locationGovernorate: r.location_governorate,
      auctionStart: r.sale_start || r.lot_start, auctionEnd: r.sale_end || r.lot_end,
      imageCount: r.image_count, viewCount: r.view_count, bidCount: r.bid_count, sellerType: r.seller_type,
    });
    const readiness = computeReadiness(ctx, Date.now()).overallScore;
    const startAt = r.sale_start || r.lot_start;
    const endAt = r.sale_end || r.lot_end;
    const timeToAuctionMs = startAt ? Date.parse(startAt) - Date.now() : null;
    const ended = (endAt ? Date.parse(endAt) < Date.now() : false) ||
      ['sold', 'closed', 'cancelled'].includes(String(r.lot_status || '').toLowerCase()) ||
      ['closed', 'cancelled'].includes(String(r.sale_status || '').toLowerCase());
    // Registrations (inscriptions à la vente) — tolérant
    let registrations: number | null = null;
    if (r.sale_id) {
      const reg = await this.ds.query(`SELECT COUNT(*)::int n FROM mazadtn.sale_registrations WHERE sale_id=$1`, [r.sale_id]).catch(() => null);
      if (reg && reg.length) registrations = Number(reg[0].n);
    }
    const hasCre = await this.ds.query(`SELECT 1 FROM mazadtn.growth_marketing_content_draft WHERE lot_id=$1 AND status='APPROVED' LIMIT 1`, [lotId]).catch(() => []);
    const hasCamp = r.sale_id ? await this.ds.query(`SELECT 1 FROM mazadtn.growth_campaign_plan WHERE sale_id=$1 AND status NOT IN ('CANCELLED') LIMIT 1`, [r.sale_id]).catch(() => []) : [];
    const lotViews = r.view_count == null ? null : Number(r.view_count);
    const bids = r.bid_count == null ? null : Number(r.bid_count);
    const bidders = Number(r.bidders || 0);
    const favorites = Number(r.favorites || 0);
    const sampleSize = (lotViews ?? 0) + (registrations ?? 0) + (bids ?? 0);
    return {
      readiness, timeToAuctionMs, auctionEnded: ended,
      lotViews, uniqueVisitors: lotViews, favorites,
      registrations, bidders, bids,
      attributionConfidence: (lotViews && lotViews > 0 ? 'MEDIUM' : 'LOW') as Grade,
      trackingReady: true, hasApprovedCreative: hasCre.length > 0, hasActiveCampaign: hasCamp.length > 0,
      sampleSize, analyticsFreshness: 'LT_24H' as Freshness,
      category: r.category, sellerType: r.seller_type,
    };
  }


  /** Calcule (et persiste) la décision d'un lot. Shadow-aware. Recommandation only. */
  async computeForLot(lotId: string, actorId?: string) {
    await this.assertEnabled();
    const inputs = await this.collectInputs(lotId);
    if (!inputs) throw new NotFoundException('Lot introuvable');
    const result = evaluate(inputs);
    const channels = recommendChannels(inputs);
    const budget = recommendBudget(inputs, result.confidence);
    const shadow = await this.config.isDecisionShadowMode();
    const fp = stableFingerprint(inputs);
    const expires = new Date(Date.now() + 3600000).toISOString(); // TTL 1h (données dynamiques)

    const snap = await this.ds.query(
      `INSERT INTO mazadtn.growth_decision_snapshot
        (entity_type, entity_id, priority_score, confidence, auction_phase, funnel, lot_state,
         signals, components, matched_rules, recommendations, input_fingerprint, engine_version, shadow, expires_at)
       VALUES ('LOT',$1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10::jsonb,$11,$12,$13,$14)
       RETURNING id`,
      [lotId, result.priorityScore, result.confidence, result.phase, result.funnel, result.lotState,
       JSON.stringify({ inputs, channels, budget }), JSON.stringify(result.components),
       JSON.stringify(result.recommendations.map((r) => ({ ruleId: r.ruleId, v: r.ruleVersion }))),
       JSON.stringify(result.recommendations), fp, result.engineVersion, shadow, expires],
    );
    const snapId = snap[0].id;
    for (const rc of result.recommendations) {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_decision_recommendation (snapshot_id, entity_id, type, severity, reason_code, confidence, rule_id, rule_version, payload, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,'NEW')`,
        [snapId, lotId, rc.type, rc.severity, rc.reasonCode, rc.confidence, rc.ruleId, rc.ruleVersion, JSON.stringify(rc)],
      );
    }
    this.audit('computed', lotId, actorId, { snapId, priority: result.priorityScore, shadow });
    return { snapshotId: snapId, ...result, channels, budget, shadow };
  }

  /** Recalcul par lot batch (lots actifs/à venir). Idempotent, pagination. */
  async recomputeBatch(limit = 50, actorId?: string) {
    await this.assertEnabled();
    const lots = await this.ds.query(
      `SELECT l.id FROM mazadtn.lots l LEFT JOIN mazadtn.sales sa ON sa.id=l.sale_id
       WHERE l.deleted_at IS NULL AND LOWER(COALESCE(sa.status,'')) IN ('active','upcoming','published')
       ORDER BY l.updated_at DESC NULLS LAST LIMIT $1`, [Math.min(200, limit)],
    ).catch(() => []);
    let n = 0;
    for (const l of lots) { try { await this.computeForLot(l.id, actorId); n++; } catch { /* fail-open par lot */ } }
    return { computed: n };
  }

  async list(limit = 100) {
    await this.assertEnabled();
    return this.ds.query(
      `SELECT DISTINCT ON (entity_id) id, entity_id, priority_score, confidence, auction_phase, funnel, lot_state, recommendations, created_at
       FROM mazadtn.growth_decision_snapshot ORDER BY entity_id, created_at DESC LIMIT $1`, [Math.min(500, limit)],
    );
  }
  async getForLot(lotId: string) {
    await this.assertEnabled();
    const s = await this.ds.query(`SELECT * FROM mazadtn.growth_decision_snapshot WHERE entity_id=$1 ORDER BY created_at DESC LIMIT 1`, [lotId]);
    if (!s.length) throw new NotFoundException('Aucune décision (lancer un recompute)');
    return s[0];
  }

  async dismissRecommendation(id: string, reason: string, actorId?: string) {
    await this.assertEnabled();
    const r = await this.ds.query(`UPDATE mazadtn.growth_decision_recommendation SET status='DISMISSED', dismissed_by=$2, dismissed_reason=$3 WHERE id=$1 RETURNING entity_id`, [id, actorId ?? null, String(reason || '').slice(0, 500)]);
    if (!r.length) throw new NotFoundException('Recommandation introuvable');
    this.audit('recommendation_dismissed', r[0].entity_id, actorId, { id });
    return { id, status: 'DISMISSED' };
  }

  /** Crée un DRAFT de campagne à partir d'une recommandation CREATE_CAMPAIGN.
   *  Gated proposals. NE crée qu'un DRAFT (jamais approve/schedule/publish). */
  async createCampaignDraftFromRecommendation(recId: string, actorId?: string) {
    await this.assertEnabled();
    if (!(await this.config.isDecisionProposalsEnabled())) throw new ForbiddenException('Proposals désactivées.');
    const rec = await this.ds.query(`SELECT entity_id, type FROM mazadtn.growth_decision_recommendation WHERE id=$1`, [recId]);
    if (!rec.length) throw new NotFoundException('Recommandation introuvable');
    const lotId = rec[0].entity_id;
    const lot = await this.ds.query(`SELECT sale_id FROM mazadtn.lots WHERE id=$1`, [lotId]);
    const created = await this.campaigns.createPlan({ name: `Proposition auto — lot ${String(lotId).slice(0, 8)}`, saleId: lot[0]?.sale_id, objective: 'BIDDERS' }, actorId);
    if (lotId) await this.campaigns.addLots(created.id, [lotId], actorId);
    await this.ds.query(`UPDATE mazadtn.growth_decision_recommendation SET status='APPLIED' WHERE id=$1`, [recId]);
    this.audit('campaign_draft_created_from_recommendation', lotId, actorId, { recId, campaignId: created.id });
    return { campaignId: created.id, status: 'DRAFT', published: false, approved: false, scheduled: false };
  }

  // ── Alertes (répétition + hystérésis + dédup) ──
  async listAlerts() {
    await this.assertEnabled();
    return this.ds.query(`SELECT * FROM mazadtn.growth_decision_alert WHERE state IN ('OPEN','ACKNOWLEDGED') ORDER BY last_seen_at DESC LIMIT 200`);
  }
  async acknowledgeAlert(id: string, actorId?: string) {
    await this.assertEnabled();
    const r = await this.ds.query(`UPDATE mazadtn.growth_decision_alert SET state='ACKNOWLEDGED', acknowledged_by=$2 WHERE id=$1 RETURNING id`, [id, actorId ?? null]);
    if (!r.length) throw new NotFoundException('Alerte introuvable');
    this.audit('alert_acknowledged', null, actorId, { id });
    return { id, state: 'ACKNOWLEDGED' };
  }
}
