import { ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { GrowthConfigService } from '../growth-foundations/config/growth-config.service';
import { emitGrowth } from '../../common/growth-events';
import { buildSafeLotContext } from '../ai-provider/ai-input-sanitizer';
import { computeReadiness } from '../marketing-content/marketing-readiness';
import { TemporalSnapshot, TemporalCoverage, CaptureTrigger, LotOutcome } from './temporal.types';
import { SNAPSHOT_VERSION, SOURCE_VERSION, CORE_CHECKPOINTS, DEFAULT_CAPTURE_INTERVAL_MS } from './temporal.constants';
import { TemporalMetrics } from './alerting/temporal-metrics';
import { TemporalAlertService } from './alerting/temporal-alert.service';
import { evaluateTemporalAlerts } from './alerting/temporal-alert-rules';
import { DEFAULT_TEMPORAL_ALERT_CONFIG } from './alerting/temporal-alert.constants';
import { TemporalCycleReport } from './alerting/temporal-alert.types';
import { classifyCheckpoint, auctionPhaseAt, hoursToEnd } from './checkpoint-mapping';
import { bucketFor } from './snapshot-bucket';
import { assessQuality } from './data-quality';
import { computeCoverage } from './coverage-status';
import { checkSnapshotPrivacy, stripToAllowed } from './privacy-guard';
import { assessBackfill, backfillSummary } from './backfill-audit';
import { DEFAULT_RETENTION, estimateStorage } from './retention';

/**
 * TemporalGrowthDataService (§35) — COLLECTE / HISTORISE / AGRÈGE / VERSIONNE / CONTRÔLE
 * QUALITÉ. Lecture seule du métier, écriture seulement dans les tables temporelles.
 * AUCUNE PII, AUCUN entraînement ML, AUCUNE action métier, AUCUNE dépense. Tout gated OFF.
 *
 * IMMUABILITÉ (§5) : jamais d'UPDATE d'un snapshot passé. AS-OF strict (§6). Manual capture
 * = NOW uniquement, jamais backdaté (§42/§43).
 */
@Injectable()
export class TemporalGrowthDataService {
  private readonly logger = new Logger('TemporalGrowthData');

  // État runtime pour l'alerting (overlap/coverage/failures) — en mémoire, fail-open.
  private cycleRunning = false;
  private lastSuccessAtMs: number | null = null;
  private lastCycleEndAtMs: number | null = null;
  private recentFailureTimestamps: number[] = [];

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly events: EventEmitter2,
    // Alerting/observabilité OPTIONNELS : la collecte fonctionne sans (découplage + fail-open).
    @Optional() private readonly metrics?: TemporalMetrics,
    @Optional() private readonly alerts?: TemporalAlertService,
  ) {}

  private audit(action: string, entityId: string | null, actorId?: string, details?: any) {
    this.ds.query(`INSERT INTO mazadtn.growth_temporal_audit (action, entity_id, actor_id, details) VALUES ($1,$2,$3,$4::jsonb)`,
      [action, entityId, actorId ?? null, JSON.stringify(details ?? {})]).catch(() => undefined);
    emitGrowth(this.events, `temporal.${action}`, { entityId }, actorId ?? null);
  }
  private async count(sql: string, p: any[] = []): Promise<number> {
    const r = await this.ds.query(sql, p).catch(() => null);
    return r && r.length ? Number(r[0].n ?? 0) : 0;
  }

  /** Lot metrics EN BATCH (§27/§28 : 1 requête, pas de fan-out N+1). */
  private lotMetricsSql(filterActive: boolean): string {
    return `SELECT l.id AS lot_id, l.sale_id, l.title, l.description, l.category_id, l.location_city, l.location_governorate,
              l.starting_price, l.reserve_price, l.starts_at AS lot_start, l.ends_at AS lot_end, l.status AS lot_status,
              l.view_count, l.bid_count,
              sa.starts_at AS sale_start, sa.ends_at AS sale_end, sa.status AS sale_status,
              c.name_fr AS category, s.seller_type,
              (SELECT COUNT(*) FROM mazadtn.lot_photos p WHERE p.lot_id=l.id) AS image_count,
              (SELECT COUNT(*) FROM mazadtn.lot_favorites f WHERE f.lot_id=l.id AND f.deleted_at IS NULL) AS favorites,
              (SELECT COUNT(DISTINCT b.bidder_user_id) FROM mazadtn.bids b WHERE b.lot_id=l.id) AS bidders,
              (SELECT COUNT(*) FROM mazadtn.sale_registrations r WHERE r.sale_id=l.sale_id) AS registrations,
              (SELECT 1 FROM mazadtn.growth_campaign_plan gp WHERE gp.sale_id=l.sale_id AND gp.status NOT IN ('CANCELLED') LIMIT 1) AS has_campaign
       FROM mazadtn.lots l
       LEFT JOIN mazadtn.categories c ON c.id=l.category_id
       LEFT JOIN mazadtn.sellers s ON s.id=l.seller_id
       LEFT JOIN mazadtn.sales sa ON sa.id=l.sale_id
       WHERE l.deleted_at IS NULL ${filterActive ? `AND LOWER(COALESCE(sa.status,'')) IN ('active','upcoming','published')` : `AND l.id = $1`}`;
  }

  private buildSnapshot(r: any, nowMs: number, trigger: CaptureTrigger): TemporalSnapshot {
    const startAt = r.sale_start || r.lot_start;
    const endAt = r.sale_end || r.lot_end;
    const startMs = startAt ? Date.parse(startAt) : null;
    const endMs = endAt ? Date.parse(endAt) : null;
    const ended = (endMs != null && endMs < nowMs) ||
      ['sold', 'closed', 'cancelled'].includes(String(r.lot_status || '').toLowerCase()) ||
      ['closed', 'cancelled', 'finished'].includes(String(r.sale_status || '').toLowerCase());
    const ctx = buildSafeLotContext({
      title: r.title, description: r.description, category: r.category, startingPrice: r.starting_price,
      reservePrice: r.reserve_price, locationCity: r.location_city, locationGovernorate: r.location_governorate,
      auctionStart: startAt, auctionEnd: endAt, imageCount: Number(r.image_count || 0),
      viewCount: r.view_count, bidCount: r.bid_count, sellerType: r.seller_type,
    });
    const readiness = computeReadiness(ctx, nowMs).overallScore;
    const views = r.view_count == null ? null : Number(r.view_count);
    return {
      lotId: r.lot_id, saleId: r.sale_id ?? null, capturedAt: nowMs,
      auctionStartAt: startMs, auctionEndAt: endMs,
      auctionPhase: auctionPhaseAt(nowMs, startMs, endMs, ended),
      hoursToAuctionEnd: endMs != null ? Number((hoursToEnd(nowMs, endMs) ?? 0).toFixed(2)) : null,
      checkpointLabel: classifyCheckpoint(nowMs, endMs),
      lotViews: views, uniqueVisitors: views, // approx cumulée (aucune PII)
      favorites: Number(r.favorites || 0), registrations: Number(r.registrations || 0),
      bidders: Number(r.bidders || 0), bids: r.bid_count == null ? null : Number(r.bid_count),
      marketingReadiness: readiness, trackingQuality: null, attributionQuality: null,
      campaignExists: !!r.has_campaign, campaignStatus: r.has_campaign ? 'PRESENT' : null,
      quality: 'COMPLETE', qualityReasons: [], captureTrigger: trigger,
      bucket: bucketFor(nowMs, DEFAULT_CAPTURE_INTERVAL_MS),
      snapshotVersion: SNAPSHOT_VERSION, sourceVersion: SOURCE_VERSION,
    };
  }

  private async prevSnapshot(lotId: string, beforeMs: number): Promise<TemporalSnapshot | null> {
    const r = await this.ds.query(
      `SELECT lot_id, captured_at, lot_views, unique_visitors, favorites, registrations, bidders, bids
       FROM mazadtn.growth_lot_temporal_snapshot WHERE lot_id=$1 AND captured_at < $2 ORDER BY captured_at DESC LIMIT 1`,
      [lotId, new Date(beforeMs).toISOString()]).catch(() => []);
    if (!r.length) return null;
    const x = r[0];
    return {
      lotId: x.lot_id, saleId: null, capturedAt: Date.parse(x.captured_at), auctionStartAt: null, auctionEndAt: null,
      auctionPhase: 'UNKNOWN', hoursToAuctionEnd: null, checkpointLabel: null,
      lotViews: numOrNull(x.lot_views), uniqueVisitors: numOrNull(x.unique_visitors), favorites: numOrNull(x.favorites),
      registrations: numOrNull(x.registrations), bidders: numOrNull(x.bidders), bids: numOrNull(x.bids),
      marketingReadiness: null, trackingQuality: null, attributionQuality: null, campaignExists: false, campaignStatus: null,
      quality: 'COMPLETE', qualityReasons: [], captureTrigger: 'PERIODIC', bucket: 0, snapshotVersion: SNAPSHOT_VERSION, sourceVersion: SOURCE_VERSION,
    };
  }

  private async persist(snap: TemporalSnapshot, actorId?: string): Promise<{ inserted: boolean; quality: string; status: 'inserted' | 'skipped' | 'failed' }> {
    // Défense privacy avant écriture.
    const pv = checkSnapshotPrivacy(snap as any);
    if (!pv.ok) { this.logger.warn(`snapshot privacy violation lot ${snap.lotId}: ${pv.violations.join(',')}`); return { inserted: false, quality: 'INCONSISTENT', status: 'failed' }; }
    const prev = await this.prevSnapshot(snap.lotId, snap.capturedAt);
    const q = assessQuality(snap, prev, snap.capturedAt);
    const s = stripToAllowed({ ...snap, quality: q.quality, qualityReasons: q.reasons });
    // Idempotence (§11) : ON CONFLICT (lot_id,bucket,version) DO NOTHING.
    let status: 'inserted' | 'skipped' | 'failed';
    try {
      const res = await this.ds.query(
        `INSERT INTO mazadtn.growth_lot_temporal_snapshot
          (lot_id, sale_id, captured_at, auction_start_at, auction_end_at, auction_phase, hours_to_end, checkpoint_label,
           lot_views, unique_visitors, favorites, registrations, bidders, bids, marketing_readiness, tracking_quality,
           attribution_quality, campaign_exists, campaign_status, quality, quality_reasons, capture_trigger, bucket, snapshot_version, source_version)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::jsonb,$22,$23,$24,$25)
         ON CONFLICT (lot_id, bucket, snapshot_version) DO NOTHING RETURNING id`,
        [s.lotId, s.saleId, iso(s.capturedAt), iso(s.auctionStartAt), iso(s.auctionEndAt), s.auctionPhase, s.hoursToAuctionEnd, s.checkpointLabel,
         s.lotViews, s.uniqueVisitors, s.favorites, s.registrations, s.bidders, s.bids, s.marketingReadiness, s.trackingQuality,
         s.attributionQuality, s.campaignExists, s.campaignStatus, q.quality, JSON.stringify(q.reasons), s.captureTrigger, s.bucket, s.snapshotVersion, s.sourceVersion],
      );
      status = res.length > 0 ? 'inserted' : 'skipped'; // skipped = conflit idempotent (pas un échec)
    } catch (e: any) {
      this.logger.warn(`persist snapshot échec: ${e?.message}`);
      status = 'failed';
    }
    return { inserted: status === 'inserted', quality: q.quality, status };
  }

  // ── Capture ──
  /** Capture NOW un lot (manual/event). Manual = NOW uniquement (§42/§43). */
  async captureLot(lotId: string, nowMs: number, trigger: CaptureTrigger = 'MANUAL', actorId?: string) {
    if (!(await this.config.isTemporalCollectionEnabled())) throw new ForbiddenException('Historisation temporelle désactivée (growth.temporalCollection.enabled=false).');
    const rows = await this.ds.query(this.lotMetricsSql(false), [lotId]).catch(() => []);
    if (!rows.length) throw new NotFoundException('Lot introuvable');
    const snap = this.buildSnapshot(rows[0], nowMs, trigger);
    const { inserted, quality } = await this.persist(snap, actorId);
    this.audit(trigger === 'MANUAL' ? 'manual_capture_requested' : 'temporal_capture_completed', lotId, actorId, { inserted, bucket: snap.bucket, trigger });
    return { lotId, capturedAt: nowMs, inserted, quality, checkpoint: snap.checkpointLabel };
  }

  /** Capture périodique EN BATCH des ventes actives/à venir (§8/§26/§27). Émet un rapport de
   *  cycle pour l'alerting runtime (fail-open — n'échoue jamais la collecte ni le métier). */
  async captureActiveBatch(nowMs: number, actorId?: string, scheduledAtMs?: number) {
    if (!(await this.config.isTemporalCollectionEnabled())) return { captured: 0, skipped: 'disabled' as const, lots: 0, failures: 0, qualityIssues: 0, overlap: false, durationMs: 0 };
    const overlap = this.cycleRunning; // §12 : cycle démarré alors qu'un autre tourne
    this.cycleRunning = true;
    const startWall = Date.now();
    this.audit('temporal_capture_started', null, actorId, { nowMs, overlap });
    let inserted = 0, seen = 0, failures = 0, qualityIssues = 0;
    try {
      const rows = await this.ds.query(this.lotMetricsSql(true)).catch(() => []);
      for (const r of rows) {
        seen++;
        try {
          const res = await this.persist(this.buildSnapshot(r, nowMs, 'PERIODIC'), actorId);
          if (res.status === 'inserted') inserted++;
          if (res.status === 'failed') { failures++; this.recentFailureTimestamps.push(nowMs); }
          if (res.status === 'inserted' && res.quality !== 'COMPLETE') qualityIssues++;
        } catch (e: any) { failures++; this.recentFailureTimestamps.push(nowMs); this.logger.warn(`capture lot ${r.lot_id} échec: ${e?.message}`); }
      }
      this.lastSuccessAtMs = nowMs;
    } finally {
      this.cycleRunning = false;
    }
    const durationMs = Date.now() - startWall;
    const gapMinutes = this.lastCycleEndAtMs != null ? (nowMs - this.lastCycleEndAtMs) / 60000 : null;
    this.lastCycleEndAtMs = nowMs;
    this.audit('temporal_capture_completed', null, actorId, { seen, inserted, failures, qualityIssues, overlap, queries: '2+N (1 batch metrics + prev/insert par lot)' });
    // §21/§23 ALERTING FAIL-OPEN : l'évaluation ne peut jamais casser la collecte.
    await this.safeEvaluateCycle({ nowMs, scheduledAtMs, durationMs, seen, inserted, failures, qualityIssues, overlap, gapMinutes });
    return { captured: inserted, lots: seen, failures, qualityIssues, overlap, durationMs };
  }

  /** Construit le rapport de cycle, enregistre métriques + évalue les alertes. FAIL-OPEN. */
  private async safeEvaluateCycle(p: { nowMs: number; scheduledAtMs?: number; durationMs: number; seen: number; inserted: number; failures: number; qualityIssues: number; overlap: boolean; gapMinutes: number | null }): Promise<void> {
    try {
      const environment = (process.env.NODE_ENV || 'development').toLowerCase();
      const collectorEnabled = await this.config.isTemporalCollectionEnabled().catch(() => false);
      const schedulerEnabled = await this.config.isTemporalSchedulerEnabled().catch(() => false);
      const windowMs = DEFAULT_TEMPORAL_ALERT_CONFIG.failureWindowMs;
      this.recentFailureTimestamps = this.recentFailureTimestamps.filter((t) => p.nowMs - t <= windowMs);
      const driftMs = p.scheduledAtMs != null ? Math.max(0, p.nowMs - p.scheduledAtMs) : null;
      const ratio = p.seen > 0 ? (p.qualityIssues) / p.seen : 0;
      const report: TemporalCycleReport = {
        environment, component: 'temporal-collector', collectorEnabled, schedulerEnabled,
        scheduledAtMs: p.scheduledAtMs ?? null, startedAtMs: p.nowMs, endedAtMs: p.nowMs + p.durationMs, durationMs: p.durationMs,
        intervalMs: DEFAULT_CAPTURE_INTERVAL_MS, eligibleLots: p.seen, processedLots: p.seen, created: p.inserted,
        skipped: Math.max(0, p.seen - p.inserted - p.failures), failures: p.failures,
        failuresInWindow: this.recentFailureTimestamps.length,
        qualityInconsistentStaleRatio: Number(ratio.toFixed(3)),
        counterRegressions: 0, // les régressions individuelles sont déjà en quality INCONSISTENT
        coverageGapMinutes: p.gapMinutes, driftMs, overlap: p.overlap,
        minutesSinceLastSuccess: this.lastSuccessAtMs != null ? (p.nowMs - this.lastSuccessAtMs) / 60000 : null,
      };
      this.metrics?.recordCycle({ durationMs: p.durationMs, lots: p.seen, created: p.inserted, failures: p.failures, qualityIssues: p.qualityIssues, driftMs, overlap: p.overlap, latencyPerLotMs: p.seen > 0 ? Number((p.durationMs / p.seen).toFixed(2)) : null });
      const conditions = evaluateTemporalAlerts(report);
      await this.alerts?.apply(conditions, environment, collectorEnabled, schedulerEnabled);
    } catch (e: any) {
      this.logger.warn(`safeEvaluateCycle échec (non bloquant): ${e?.message}`);
    }
  }

  /** Watchdog COLLECTION_STOPPED (§22) : évalue même sans fin de cycle. FAIL-OPEN. */
  async evaluateWatchdog(nowMs: number): Promise<void> {
    try {
      const collectorEnabled = await this.config.isTemporalCollectionEnabled().catch(() => false);
      const schedulerEnabled = await this.config.isTemporalSchedulerEnabled().catch(() => false);
      const environment = (process.env.NODE_ENV || 'development').toLowerCase();
      const report: TemporalCycleReport = {
        environment, component: 'temporal-collector', collectorEnabled, schedulerEnabled,
        scheduledAtMs: null, startedAtMs: nowMs, endedAtMs: nowMs, durationMs: 0, intervalMs: DEFAULT_CAPTURE_INTERVAL_MS,
        eligibleLots: 0, processedLots: 0, created: 0, skipped: 0, failures: 0, failuresInWindow: this.recentFailureTimestamps.length,
        qualityInconsistentStaleRatio: 0, counterRegressions: 0, coverageGapMinutes: null, driftMs: null, overlap: false,
        minutesSinceLastSuccess: this.lastSuccessAtMs != null ? (nowMs - this.lastSuccessAtMs) / 60000 : null,
      };
      // N'évaluer QUE la règle COLLECTION_STOPPED via l'engine (les autres sont neutres ici).
      const conditions = evaluateTemporalAlerts(report).filter((c) => c.type === 'TEMPORAL_COLLECTION_STOPPED');
      await this.alerts?.apply(conditions, environment, collectorEnabled, schedulerEnabled);
    } catch (e: any) { this.logger.warn(`evaluateWatchdog échec: ${e?.message}`); }
  }

  /** Résumé santé alerting (flags réels + métriques runtime). Fail-open. */
  async alertHealth() {
    const collectorEnabled = await this.config.isTemporalCollectionEnabled().catch(() => false);
    const schedulerEnabled = await this.config.isTemporalSchedulerEnabled().catch(() => false);
    if (!this.alerts) return { health: 'UNKNOWN', activeAlerts: 0, bySeverity: {}, metrics: this.metrics?.snapshot() ?? {} };
    return this.alerts.health(null, collectorEnabled, schedulerEnabled);
  }

  // ── AS-OF & historique (§6) ──
  async getSnapshotAsOf(lotId: string, tsMs: number) {
    const r = await this.ds.query(
      `SELECT * FROM mazadtn.growth_lot_temporal_snapshot WHERE lot_id=$1 AND captured_at <= $2 ORDER BY captured_at DESC LIMIT 1`,
      [lotId, iso(tsMs)]).catch(() => []);
    return r.length ? r[0] : null;
  }
  async getHistory(lotId: string) {
    return this.ds.query(`SELECT * FROM mazadtn.growth_lot_temporal_snapshot WHERE lot_id=$1 ORDER BY captured_at ASC LIMIT 1000`, [lotId]).catch(() => []);
  }

  // ── Outcome (label futur, APRÈS clôture, table séparée — §22/§23/§24) ──
  async recordOutcome(lotId: string, nowMs: number, actorId?: string) {
    if (!(await this.config.isTemporalCollectionEnabled())) throw new ForbiddenException('Historisation désactivée.');
    const rows = await this.ds.query(
      `SELECT l.id lot_id, l.sale_id, l.ends_at lot_end, l.status lot_status, sa.ends_at sale_end, sa.status sale_status,
              l.bid_count, (SELECT COUNT(DISTINCT b.bidder_user_id) FROM mazadtn.bids b WHERE b.lot_id=l.id) bidders
       FROM mazadtn.lots l LEFT JOIN mazadtn.sales sa ON sa.id=l.sale_id WHERE l.id=$1 AND l.deleted_at IS NULL`, [lotId]).catch(() => []);
    if (!rows.length) throw new NotFoundException('Lot introuvable');
    const r = rows[0];
    const endMs = (r.sale_end || r.lot_end) ? Date.parse(r.sale_end || r.lot_end) : null;
    const ended = (endMs != null && endMs < nowMs) || ['sold', 'closed', 'cancelled'].includes(String(r.lot_status || '').toLowerCase());
    if (!ended) return { lotId, recorded: false, reason: 'AUCTION_NOT_ENDED' }; // pas de label avant la fin
    const bidderCount = Number(r.bidders || 0);
    const bidCount = Number(r.bid_count || 0);
    const sold = String(r.lot_status || '').toLowerCase() === 'sold';
    await this.ds.query(
      `INSERT INTO mazadtn.growth_lot_outcome (lot_id, sale_id, auction_ended_at, had_bidder, bidder_count, bid_count, sold, winning_bid_amount, payment_completed, commission_amount)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (lot_id) DO UPDATE SET had_bidder=EXCLUDED.had_bidder, bidder_count=EXCLUDED.bidder_count, bid_count=EXCLUDED.bid_count, sold=EXCLUDED.sold, outcome_recorded_at=NOW()`,
      [lotId, r.sale_id, iso(endMs ?? nowMs), bidderCount >= 1, bidderCount, bidCount, sold, null, null, null],
    ).catch((e) => this.logger.warn(`outcome échec: ${e?.message}`));
    this.audit('outcome_recorded', lotId, actorId, { bidderCount, sold });
    return { lotId, recorded: true, hadBidder: bidderCount >= 1, sold };
  }

  // ── Couverture / statut (§38/§39/§40/§45) ──
  async getCoverage(nowMs: number): Promise<TemporalCoverage> {
    const snapshotCount = await this.count(`SELECT COUNT(*)::int n FROM mazadtn.growth_lot_temporal_snapshot`);
    const lotsCovered = await this.count(`SELECT COUNT(DISTINCT lot_id)::int n FROM mazadtn.growth_lot_temporal_snapshot`);
    const eligibleLots = await this.count(`SELECT COUNT(*)::int n FROM mazadtn.lots l LEFT JOIN mazadtn.sales sa ON sa.id=l.sale_id WHERE l.deleted_at IS NULL AND LOWER(COALESCE(sa.status,'')) IN ('active','upcoming','published','closed','finished')`);
    const bounds = await this.ds.query(`SELECT MIN(captured_at) f, MAX(captured_at) l FROM mazadtn.growth_lot_temporal_snapshot`).catch(() => []);
    const first = bounds.length && bounds[0].f ? Date.parse(bounds[0].f) : null;
    const latest = bounds.length && bounds[0].l ? Date.parse(bounds[0].l) : null;
    const qualityIssues = await this.count(`SELECT COUNT(*)::int n FROM mazadtn.growth_lot_temporal_snapshot WHERE quality IN ('INCONSISTENT','STALE','PARTIAL')`);
    const checkpoints: import('./temporal.types').CheckpointCoverage[] = [];
    for (const label of CORE_CHECKPOINTS) {
      const covered = await this.count(`SELECT COUNT(DISTINCT lot_id)::int n FROM mazadtn.growth_lot_temporal_snapshot WHERE checkpoint_label=$1`, [label]);
      const eligible = lotsCovered; // parmi les lots suivis
      checkpoints.push({ label, eligible, covered, pct: eligible > 0 ? Number(((covered / eligible) * 100).toFixed(1)) : 0 });
    }
    return computeCoverage({ snapshotCount, lotsCovered, eligibleLots, firstSnapshotAt: first, latestSnapshotAt: latest, nowMs, checkpoints, qualityIssues });
  }

  async getStatus(nowMs: number) {
    const cov = await this.getCoverage(nowMs);
    return {
      status: cov.status, snapshotCount: cov.snapshotCount, lotsCovered: cov.lotsCovered,
      firstSnapshotAt: cov.firstSnapshotAt, latestSnapshotAt: cov.latestSnapshotAt,
      historyDays: cov.historyDays, temporalCoveragePercent: cov.temporalCoveragePercent,
      qualityIssues: cov.qualityIssues,
      flags: {
        enabled: await this.config.isTemporalCollectionEnabled(),
        scheduler: await this.config.isTemporalSchedulerEnabled(),
        eventDriven: await this.config.isTemporalEventDrivenEnabled(),
        backfill: await this.config.isTemporalBackfillEnabled(),
      },
      retention: DEFAULT_RETENTION,
    };
  }

  // ── Backfill audit (§32/§33/§34 : jamais de synthétique) ──
  async backfillAudit() {
    const bidsHasTs = await this.hasColumn('bids', 'created_at');
    const regsHasTs = await this.hasColumn('sale_registrations', 'created_at');
    const favHasTs = await this.hasColumn('lot_favorites', 'created_at');
    const assessments = assessBackfill({ bids: bidsHasTs, registrations: regsHasTs, views: false, favorites: favHasTs });
    return { assessments, summary: backfillSummary(assessments), note: 'AUCUN historique synthétique n\'est fabriqué. Backfill possible seulement pour les champs RECONSTRUCTIBLE.' };
  }
  private async hasColumn(table: string, col: string): Promise<boolean> {
    const r = await this.ds.query(`SELECT 1 FROM information_schema.columns WHERE table_schema='mazadtn' AND table_name=$1 AND column_name=$2 LIMIT 1`, [table, col]).catch(() => []);
    return r.length > 0;
  }

  storageEstimate(activeLots = 500, snapshotsPerLotPerDay = 48) {
    return estimateStorage({ activeLots, snapshotsPerLotPerDay, bytesPerRow: 300 });
  }
}

function numOrNull(v: any): number | null { return v == null ? null : Number(v); }
function iso(ms: number | null): string | null { return ms == null ? null : new Date(ms).toISOString(); }
