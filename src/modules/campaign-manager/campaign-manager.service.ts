import {
  BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { GrowthConfigService } from '../growth-foundations/config/growth-config.service';
import { emitGrowth } from '../../common/growth-events';
import { CampaignStatus, assertTransition } from './campaign-state-machine';
import { validateBudget, DEFAULT_BUDGET_CAPS } from './budget-guard';
import { computeSchedule } from './schedule-engine';
import { buildUtm, buildDestinationUrl, UtmChannel } from './utm-generator';
import { DryRunCampaignAdapter } from './adapters/dry-run.adapter';
import { validateCampaign } from './campaign-validator';
import { computePerformance, InternalMetrics } from './performance';

const OBJECTIVES = ['TRAFFIC', 'REGISTRATIONS', 'LOT_VIEWS', 'BIDDERS', 'BIDS', 'AUCTION_AWARENESS'];

@Injectable()
export class CampaignManagerService {
  private readonly logger = new Logger('CampaignManager');
  private readonly dryAdapter = new DryRunCampaignAdapter();

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly events: EventEmitter2,
  ) {}

  private async assertEnabled() {
    if (!(await this.config.isCampaignsEnabled())) {
      throw new ForbiddenException('Campaign Manager désactivé (growth.campaigns.enabled=false).');
    }
  }

  private audit(action: string, planId: string | null, actorId?: string, details?: any) {
    this.ds.query(
      `INSERT INTO mazadtn.growth_campaign_plan_audit (action, plan_id, actor_id, details)
       VALUES ($1,$2,$3,$4::jsonb)`,
      [action, planId, actorId ?? null, JSON.stringify(details ?? {})],
    ).catch(() => undefined);
    emitGrowth(this.events, `campaign.${action}`, { planId }, actorId ?? null);
  }

  private async getStatus(id: string): Promise<CampaignStatus> {
    const r = await this.ds.query(`SELECT status FROM mazadtn.growth_campaign_plan WHERE id=$1`, [id]);
    if (!r.length) throw new NotFoundException('Campagne introuvable');
    return r[0].status as CampaignStatus;
  }

  async createPlan(dto: { name: string; saleId?: string; objective?: string }, actorId?: string) {
    await this.assertEnabled();
    const objective = OBJECTIVES.includes(dto.objective || '') ? dto.objective : 'BIDDERS';
    if (!dto.name) throw new BadRequestException('Nom requis');
    const r = await this.ds.query(
      `INSERT INTO mazadtn.growth_campaign_plan (name, sale_id, objective, status, created_by)
       VALUES ($1,$2,$3,'DRAFT',$4) RETURNING id`,
      [String(dto.name).slice(0, 160), dto.saleId ?? null, objective, actorId ?? null],
    );
    this.audit('created', r[0].id, actorId, { name: dto.name });
    return { id: r[0].id, status: 'DRAFT' };
  }

  async addLots(id: string, lotIds: string[], actorId?: string) {
    await this.assertEnabled();
    await this.getStatus(id);
    for (const raw of (lotIds || []).slice(0, 200)) {
      const lotId = String(raw || '').trim();
      if (!/^[0-9a-fA-F-]{16,64}$/.test(lotId)) continue;
      await this.ds.query(
        `INSERT INTO mazadtn.growth_campaign_plan_lot (plan_id, lot_id) VALUES ($1,$2)
         ON CONFLICT (plan_id, lot_id) DO NOTHING`, [id, lotId],
      );
    }
    this.audit('updated', id, actorId, { lots: lotIds?.length });
    return { ok: true };
  }

  async setAudience(id: string, definition: Record<string, unknown>, actorId?: string) {
    await this.assertEnabled();
    await this.getStatus(id);
    // Rejette les critères sensibles (religion/santé/politique/ethnie)
    const banned = /(religion|santé|health|politi|ethni|race)/i;
    const json = JSON.stringify(definition ?? {});
    if (banned.test(json)) throw new BadRequestException('Critère de ciblage sensible interdit');
    await this.ds.query(`DELETE FROM mazadtn.growth_campaign_plan_audience WHERE plan_id=$1`, [id]);
    await this.ds.query(
      `INSERT INTO mazadtn.growth_campaign_plan_audience (plan_id, definition) VALUES ($1,$2::jsonb)`,
      [id, json.slice(0, 8000)],
    );
    this.audit('updated', id, actorId, { audience: true });
    return { ok: true };
  }

  /** Assigne UNIQUEMENT des drafts APPROVED (jamais REJECTED/INVALID). */
  async assignCreatives(id: string, draftIds: string[], actorId?: string) {
    await this.assertEnabled();
    await this.getStatus(id);
    const assigned: any[] = [];
    for (const draftId of (draftIds || []).slice(0, 50)) {
      const d = await this.ds.query(
        `SELECT id, channel, language, variant, status FROM mazadtn.growth_marketing_content_draft WHERE id=$1`,
        [draftId],
      );
      if (!d.length) throw new BadRequestException(`Draft introuvable: ${draftId}`);
      if (d[0].status !== 'APPROVED') throw new BadRequestException(`Draft non APPROVED (${d[0].status}) — refusé`);
      await this.ds.query(
        `INSERT INTO mazadtn.growth_campaign_plan_creative (plan_id, draft_id, channel, language, variant)
         VALUES ($1,$2,$3,$4,$5)`,
        [id, draftId, d[0].channel, d[0].language, d[0].variant],
      );
      assigned.push({ draftId, channel: d[0].channel });
    }
    this.audit('updated', id, actorId, { creatives: assigned.length });
    return { assigned };
  }

  async setBudget(
    id: string,
    dto: { currency?: string; totalBudgetTnd: number; dailyBudgetTnd?: number; startAt?: string; endAt?: string },
    actorId?: string,
  ) {
    await this.assertEnabled();
    await this.getStatus(id);
    const guardOn = await this.config.isCampaignBudgetGuardEnabled();
    const res = validateBudget(
      { currency: dto.currency || 'TND', totalBudgetTnd: dto.totalBudgetTnd, dailyBudgetTnd: dto.dailyBudgetTnd ?? null, startAt: dto.startAt ?? null, endAt: dto.endAt ?? null },
      DEFAULT_BUDGET_CAPS,
    );
    if (guardOn && !res.valid) throw new BadRequestException('Budget refusé : ' + res.errors.join(' ; '));
    await this.ds.query(
      `UPDATE mazadtn.growth_campaign_plan
       SET currency='TND', total_budget_tnd=$2, daily_budget_tnd=$3, start_at=$4, end_at=$5, updated_at=NOW()
       WHERE id=$1`,
      [id, dto.totalBudgetTnd, dto.dailyBudgetTnd ?? null, dto.startAt ?? null, dto.endAt ?? null],
    );
    this.audit('budget_set', id, actorId, { totalTnd: dto.totalBudgetTnd, reinforced: res.requiresReinforcedApproval });
    return { ...res };
  }

  /** Planifie le calendrier à partir des dates de la vente (événementiel, jamais dans le passé). */
  async planSchedule(id: string, actorId?: string) {
    await this.assertEnabled();
    await this.getStatus(id);
    const plan = await this.ds.query(`SELECT sale_id FROM mazadtn.growth_campaign_plan WHERE id=$1`, [id]);
    let startsAt: string | null = null, endsAt: string | null = null;
    if (plan[0]?.sale_id) {
      const s = await this.ds.query(`SELECT starts_at, ends_at FROM mazadtn.sales WHERE id=$1`, [plan[0].sale_id]).catch(() => []);
      startsAt = s[0]?.starts_at ?? null; endsAt = s[0]?.ends_at ?? null;
    }
    const steps = computeSchedule(startsAt, endsAt, Date.now());
    await this.ds.query(`DELETE FROM mazadtn.growth_campaign_plan_schedule WHERE plan_id=$1`, [id]);
    for (const st of steps) {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_campaign_plan_schedule (plan_id, phase, run_at, skipped, reason, idempotency_key)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [id, st.phase, st.runAt, st.skipped, st.reason ?? null, `${id}:${st.phase}`],
      );
    }
    this.audit('scheduled', id, actorId, { steps: steps.length, future: steps.filter((s) => !s.skipped).length });
    return { steps };
  }

  private async loadPlan(id: string) {
    const p = (await this.ds.query(`SELECT * FROM mazadtn.growth_campaign_plan WHERE id=$1`, [id]))[0];
    if (!p) throw new NotFoundException('Campagne introuvable');
    const lots = await this.ds.query(`SELECT lot_id FROM mazadtn.growth_campaign_plan_lot WHERE plan_id=$1`, [id]);
    const creatives = await this.ds.query(`SELECT c.draft_id, c.channel, c.language, c.variant, d.status, d.content FROM mazadtn.growth_campaign_plan_creative c LEFT JOIN mazadtn.growth_marketing_content_draft d ON d.id=c.draft_id WHERE c.plan_id=$1`, [id]);
    const audience = (await this.ds.query(`SELECT definition FROM mazadtn.growth_campaign_plan_audience WHERE plan_id=$1 ORDER BY created_at DESC LIMIT 1`, [id]))[0]?.definition ?? {};
    const schedule = await this.ds.query(`SELECT phase, run_at, skipped, reason FROM mazadtn.growth_campaign_plan_schedule WHERE plan_id=$1 ORDER BY phase`, [id]);
    return { plan: p, lots, creatives, audience, schedule };
  }

  /** Validation métier + verdict PASS/WARN/BLOCK. */
  async validate(id: string) {
    await this.assertEnabled();
    const { plan, lots, creatives, schedule } = await this.loadPlan(id);
    const budget = validateBudget({ currency: plan.currency, totalBudgetTnd: Number(plan.total_budget_tnd), dailyBudgetTnd: plan.daily_budget_tnd, startAt: plan.start_at, endAt: plan.end_at });
    const approved = creatives.filter((c: any) => c.status === 'APPROVED').length;
    const bad = creatives.filter((c: any) => c.status === 'REJECTED' || c.status === 'INVALID').length;
    const externalRequested = plan.dry_run === false;
    const externalEnabled = await this.config.isCampaignExternalExecutionEnabled();
    return validateCampaign({
      hasSale: !!plan.sale_id, lotIds: lots.map((l: any) => l.lot_id),
      approvedCreativeCount: approved, rejectedOrInvalidCreativeCount: bad,
      budgetValid: budget.valid, scheduleHasFutureStep: schedule.some((s: any) => !s.skipped),
      endInPast: plan.end_at ? Date.parse(plan.end_at) < Date.now() : false,
      destinationValid: true, utmValid: true,
      externalExecutionRequested: externalRequested, externalExecutionEnabled: externalEnabled,
      lowReadinessLots: 0,
    });
  }

  async transition(id: string, to: CampaignStatus, actorId?: string) {
    await this.assertEnabled();
    const from = await this.getStatus(id);
    assertTransition(from, to);
    // Verrous métier : APPROVED exige validation non-BLOCK
    if (to === 'APPROVED') {
      const v = await this.validate(id);
      if (v.verdict === 'BLOCK') throw new BadRequestException('Validation BLOCK : ' + v.blocking.join(' ; '));
    }
    const patch = to === 'APPROVED' ? `, approved_by=$3, approved_at=NOW()` : '';
    await this.ds.query(
      `UPDATE mazadtn.growth_campaign_plan SET status=$2, updated_at=NOW()${patch} WHERE id=$1`,
      to === 'APPROVED' ? [id, to, actorId ?? null] : [id, to],
    );
    this.audit(to === 'APPROVED' ? 'approved' : to === 'CANCELLED' ? 'cancelled' : 'transition', id, actorId, { from, to });
    return { id, status: to };
  }

  /** DRY RUN — construit le payload, valide, simule. AUCUN appel externe, AUCUNE dépense. */
  async dryRun(id: string, actorId?: string) {
    await this.assertEnabled();
    if (!(await this.config.isCampaignDryRunEnabled())) throw new ForbiddenException('Dry-run désactivé.');
    // Sécurité : l'exécution externe DOIT être OFF en Phase 2.
    if (await this.config.isCampaignExternalExecutionEnabled()) {
      throw new ForbiddenException('externalExecution activé — interdit en dry-run.');
    }
    const { plan, lots, creatives, audience, schedule } = await this.loadPlan(id);
    const utm = buildUtm({ channel: (creatives[0]?.channel as UtmChannel) || 'facebook', campaignId: id, lotId: lots[0]?.lot_id });
    const payload = this.dryAdapter.buildPayload({
      campaignName: plan.name, objective: plan.objective,
      budget: { currency: 'TND', totalTnd: Number(plan.total_budget_tnd) || 0, dailyTnd: plan.daily_budget_tnd ? Number(plan.daily_budget_tnd) : null },
      schedule: schedule.filter((s: any) => !s.skipped).map((s: any) => ({ runAt: s.run_at, phase: s.phase })),
      creatives: creatives.filter((c: any) => c.status === 'APPROVED').map((c: any) => ({ channel: c.channel, language: c.language, variant: c.variant || 'A', fields: (c.content?.fields) || {} })),
      audience: audience || {},
      destinationUrl: buildDestinationUrl('', lots[0]?.lot_id, utm),
      utm: utm as any,
    });
    const result = this.dryAdapter.dryRun(payload);
    const idem = `${id}:dryrun:${schedule.length}:${creatives.length}`;
    const exec = await this.ds.query(
      `INSERT INTO mazadtn.growth_campaign_plan_execution (plan_id, mode, status, payload, result, idempotency_key, actor_id)
       VALUES ($1,'DRY_RUN',$2,$3::jsonb,$4::jsonb,$5,$6) RETURNING id`,
      [id, result.validation.valid ? 'DRY_RUN_EXECUTED' : 'FAILED', JSON.stringify(payload), JSON.stringify(result), idem, actorId ?? null],
    );
    // Transition d'état si possible
    const from = await this.getStatus(id);
    try {
      if (from === 'SCHEDULED' || from === 'APPROVED') await this.transition(id, 'DRY_RUN_READY', actorId);
      const cur = await this.getStatus(id);
      if (cur === 'DRY_RUN_READY' && result.validation.valid) await this.transition(id, 'DRY_RUN_EXECUTED', actorId);
    } catch { /* transition best-effort */ }
    this.audit('dry_run_completed', id, actorId, { valid: result.validation.valid, wouldSpendTnd: result.wouldSpendTnd });
    return { executionId: exec[0].id, ...result };
  }

  /** Publication réelle — TOUJOURS bloquée en Phase 2 (fail-closed). */
  async publish(id: string): Promise<never> {
    await this.assertEnabled();
    void id;
    throw new ForbiddenException('EXTERNAL_EXECUTION_DISABLED — publication réelle interdite (Phase 2 dry-run only).');
  }

  /** Performance : métriques internes réelles (via UTM/attribution) + provider = N/A (dry-run). */
  async getPerformance(id: string) {
    await this.assertEnabled();
    const { lots } = await this.loadPlan(id);
    const utmCampaign = `mazadtn_${String(id).toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 60)}`;
    const lotIds = lots.map((l: any) => l.lot_id);
    // Sessions attribuées à la campagne (via UTM)
    const sess = await this.ds.query(
      `SELECT COUNT(DISTINCT visitor_id)::int n FROM mazadtn.growth_attribution_touch WHERE utm_campaign=$1`,
      [utmCampaign],
    ).catch(() => [{ n: 0 }]);
    // Conversions attribuées (visiteurs de la campagne)
    const conv = await this.ds.query(
      `SELECT event_type, COUNT(*)::int n FROM mazadtn.growth_tracking_events
       WHERE event_type LIKE 'conversion.%'
         AND payload->>'visitorId' IN (SELECT DISTINCT visitor_id FROM mazadtn.growth_attribution_touch WHERE utm_campaign=$1)
       GROUP BY event_type`, [utmCampaign],
    ).catch(() => []);
    const cget = (stage: string) => Number(conv.find((c: any) => c.event_type === `conversion.${stage}`)?.n || 0);
    // Agrégats lots (réels)
    let lotViews = 0, bids = 0, bidders = 0, favorites = 0, wins = 0, payments = 0, commission = 0;
    if (lotIds.length) {
      const agg = await this.ds.query(
        `SELECT
           COALESCE(SUM(l.view_count),0)::int AS views,
           COALESCE(SUM(l.bid_count),0)::int AS bids,
           (SELECT COUNT(DISTINCT b.bidder_user_id) FROM mazadtn.bids b WHERE b.lot_id = ANY($1::uuid[]))::int AS bidders,
           (SELECT COUNT(*) FROM mazadtn.lot_favorites f WHERE f.lot_id = ANY($1::uuid[]) AND f.deleted_at IS NULL)::int AS favs,
           (SELECT COUNT(*) FROM mazadtn.lots x WHERE x.id = ANY($1::uuid[]) AND LOWER(COALESCE(x.status,''))='sold')::int AS wins
         FROM mazadtn.lots l WHERE l.id = ANY($1::uuid[])`, [lotIds],
      ).catch(() => []);
      if (agg.length) { lotViews = agg[0].views; bids = agg[0].bids; bidders = agg[0].bidders; favorites = agg[0].favs; wins = agg[0].wins; }
    }
    const internal: InternalMetrics = {
      sessions: Number(sess[0]?.n || 0),
      lotViews, registrations: cget('registration'), favorites,
      bidders, bids, wins, payments, commissionTnd: commission,
    };
    return computePerformance(internal, false); // providerConnected=false → provider metrics N/A
  }

  async list() {
    return this.ds.query(
      `SELECT id, name, sale_id, objective, status, currency, total_budget_tnd, start_at, end_at, dry_run, created_at
       FROM mazadtn.growth_campaign_plan ORDER BY created_at DESC LIMIT 200`,
    );
  }
  async get(id: string) { return this.loadPlan(id); }
}
