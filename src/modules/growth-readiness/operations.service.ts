import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GrowthConfigService } from '../growth-foundations/config/growth-config.service';
import { CanaryPolicyService } from './canary-policy.service';
import { ReadinessService, ReadyStatus } from './readiness.service';
import { PlacementService } from '../growth-placements/engine/placement.service';

/**
 * OperationsService — Growth Operations (G3.0, Phases 3/5/6/7).
 *
 * Observabilité EN CONDITIONS RÉELLES du mode INTERNAL_ONLY : mode courant, KPI (CTR, latence,
 * fallback, couverture, erreurs, segments, popularité), timeline d'événements, dernières
 * décisions, et « Canary Readiness » (READY/WARNING/BLOCKED par axe).
 *
 * 100 % LECTURE SEULE. Ne lève jamais (chaque requête retombe sur une valeur neutre).
 * En mode INTERNAL_ONLY, seuls les internes produisent des décisions `shown`/`fallback` :
 * les KPI reflètent donc l'activité interne, jamais un affichage public.
 */
@Injectable()
export class OperationsService {
  private readonly HP = 'homepage.recommended';

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly policy: CanaryPolicyService,
    private readonly readiness: ReadinessService,
    private readonly placement: PlacementService,
  ) {}

  private async one(sql: string, params: any[] = []): Promise<any> {
    try { return (await this.ds.query(sql, params))?.[0] ?? {}; } catch { return {}; }
  }
  private async rows(sql: string, params: any[] = []): Promise<any[]> {
    try { return (await this.ds.query(sql, params)) ?? []; } catch { return []; }
  }
  private num(v: any): number { const n = Number(v); return Number.isFinite(n) ? n : 0; }

  /** Fenêtre temporelle SQL (jours) — bornée. */
  private win(days: number): string { return `created_at > NOW() - INTERVAL '${Math.max(1, Math.min(days, 90))} days'`; }

  // ─────────────────────────── KPI (Phases 3 & 5) ───────────────────────────
  async kpis(days = 7): Promise<any> {
    const w = this.win(days);
    const [tele, hist, reco, seg] = await Promise.all([
      this.one(`SELECT
          COUNT(*) FILTER (WHERE event_type='impression') AS impressions,
          COUNT(*) FILTER (WHERE event_type='click')      AS clicks,
          COUNT(*) FILTER (WHERE event_type='fallback')   AS fb_events,
          COUNT(DISTINCT subject_key) FILTER (WHERE event_type='impression') AS impressed_users,
          COUNT(DISTINCT subject_key) FILTER (WHERE event_type='click')      AS clicker_users,
          AVG(dwell_ms)   FILTER (WHERE dwell_ms   IS NOT NULL) AS avg_dwell_ms,
          AVG(latency_ms) FILTER (WHERE latency_ms IS NOT NULL) AS avg_latency_ms
        FROM mazadtn.growth_placement_telemetry WHERE placement_key=$1 AND ${w}`, [this.HP]),
      this.one(`SELECT
          COUNT(*) FILTER (WHERE decision='shown')    AS shown,
          COUNT(*) FILTER (WHERE decision='fallback') AS fallback,
          COUNT(*) FILTER (WHERE decision='disabled') AS disabled,
          COUNT(DISTINCT subject_key) FILTER (WHERE decision<>'disabled') AS internal_users,
          AVG(compute_ms) FILTER (WHERE decision<>'disabled') AS avg_compute_ms,
          SUM(item_count) FILTER (WHERE decision<>'disabled') AS items_served
        FROM mazadtn.growth_placement_history WHERE placement_key=$1 AND ${w}`, [this.HP]),
      this.one(`SELECT COUNT(*) AS computes, AVG(result_count) AS avg_results, AVG(compute_ms) AS avg_reco_ms
        FROM mazadtn.growth_recommendation_history WHERE ${w}`),
      this.one(`SELECT COUNT(DISTINCT segment_key) AS segments
        FROM mazadtn.growth_user_segments WHERE segment_key LIKE 'interest.%'`),
    ]);

    const impressions = this.num(tele.impressions);
    const clicks = this.num(tele.clicks);
    const shown = this.num(hist.shown);
    const fallback = this.num(hist.fallback);
    const impressedUsers = this.num(tele.impressed_users);
    const clickerUsers = this.num(tele.clicker_users);
    const pStats = this.placement.getStats();

    return {
      windowDays: days,
      internalUsersActive: this.num(hist.internal_users),
      impressions, clicks,
      ctr: impressions > 0 ? clicks / impressions : 0,
      // conversion (proxy) = utilisateurs ayant cliqué / utilisateurs ayant vu (niveau user)
      conversion: impressedUsers > 0 ? clickerUsers / impressedUsers : 0,
      avgTimeMs: Math.round(this.num(tele.avg_dwell_ms)),
      avgLatencyMs: Math.round(this.num(tele.avg_latency_ms) || this.num(hist.avg_compute_ms)),
      fallback,
      shown,
      // couverture = part servie par une vraie reco (vs fallback) sur les résolutions internes
      coverage: (shown + fallback) > 0 ? shown / (shown + fallback) : 0,
      recommendations: this.num(reco.computes),
      avgRecommendations: Math.round(this.num(reco.avg_results)),
      avgRecoComputeMs: Math.round(this.num(reco.avg_reco_ms)),
      segments: this.num(seg.segments),
      // erreurs depuis le boot (compteur mémoire du Placement Engine)
      errorsSinceBoot: this.num(pStats.errors),
    };
  }

  /** Popularité : items les plus impressionnés/cliqués (Phase 5). */
  async popularity(days = 7, limit = 10): Promise<any[]> {
    return this.rows(`SELECT item_id,
        COUNT(*) FILTER (WHERE event_type='impression') AS impressions,
        COUNT(*) FILTER (WHERE event_type='click')      AS clicks
      FROM mazadtn.growth_placement_telemetry
      WHERE placement_key=$1 AND item_id IS NOT NULL AND ${this.win(days)}
      GROUP BY item_id ORDER BY impressions DESC, clicks DESC LIMIT $2`, [this.HP, Math.min(limit, 50)]);
  }

  // ─────────────────────────── Mode + synthèse (Phase 3) ───────────────────────────
  async overview(): Promise<any> {
    const [policy, kpis, flags] = await Promise.all([
      this.policy.current('homepage_recommended'),
      this.kpis(7),
      this.flagsSnapshot(),
    ]);
    return { mode: policy.policy, publicExposed: policy.publicExposed, policy, flags, kpis };
  }

  private async flagsSnapshot(): Promise<Record<string, boolean>> {
    const [enabled, placements, reco, interests, experiments] = await Promise.all([
      this.config.isEnabled(), this.config.isPlacementsEnabled(), this.config.isRecommendationsEnabled(),
      this.config.isInterestsEnabled(), this.config.isExperimentsEnabled(),
    ]);
    return {
      'growth.enabled': enabled,
      'growth.placements.enabled': placements,
      'growth.recommendations.enabled': reco,
      'growth.interests.enabled': interests,
      'growth.experiments.enabled': experiments,
    };
  }

  // ─────────────────────────── Observabilité (Phase 6) ───────────────────────────
  async timeline(limit = 40): Promise<any[]> {
    const n = Math.min(limit, 100);
    return this.rows(
      `(SELECT created_at AS at, 'placement' AS kind, decision AS label,
               COALESCE(placement_key,'') || ' · ' || COALESCE(source,'') || ' · ' || COALESCE(item_count::text,'0') || ' items' AS detail
        FROM mazadtn.growth_placement_history ORDER BY created_at DESC LIMIT $1)
       UNION ALL
       (SELECT created_at AS at, 'telemetry' AS kind, event_type AS label,
               COALESCE(placement_key,'') || ' · ' || COALESCE(variant,'') AS detail
        FROM mazadtn.growth_placement_telemetry ORDER BY created_at DESC LIMIT $1)
       UNION ALL
       (SELECT created_at AS at, 'reco' AS kind, reason AS label,
               scope || ' · ' || COALESCE(result_count::text,'0') || ' items · ' || COALESCE(compute_ms::text,'0') || 'ms' AS detail
        FROM mazadtn.growth_recommendation_history ORDER BY created_at DESC LIMIT $1)
       ORDER BY at DESC LIMIT $1`, [n]);
  }

  async recent(limit = 15): Promise<any> {
    const n = Math.min(limit, 50);
    const [recommendations, impressions, clicks, fallbacks, decisions] = await Promise.all([
      this.rows(`SELECT user_id, scope, result_count, top_score, compute_ms, reason, created_at
        FROM mazadtn.growth_recommendation_history ORDER BY created_at DESC LIMIT $1`, [n]),
      this.rows(`SELECT subject_key, variant, item_id, position, latency_ms, created_at
        FROM mazadtn.growth_placement_telemetry WHERE event_type='impression' ORDER BY created_at DESC LIMIT $1`, [n]),
      this.rows(`SELECT subject_key, variant, item_id, position, dwell_ms, created_at
        FROM mazadtn.growth_placement_telemetry WHERE event_type='click' ORDER BY created_at DESC LIMIT $1`, [n]),
      this.rows(`SELECT placement_key, subject_key, variant, item_count, source, compute_ms, created_at
        FROM mazadtn.growth_placement_history WHERE decision='fallback' ORDER BY created_at DESC LIMIT $1`, [n]),
      this.rows(`SELECT a.subject_key, a.variant_key, a.in_traffic, a.bucket, a.assigned_at, e.key AS experiment
        FROM mazadtn.growth_experiment_assignments a
        JOIN mazadtn.growth_experiments e ON e.id = a.experiment_id
        ORDER BY a.assigned_at DESC LIMIT $1`, [n]),
    ]);
    return { recommendations, impressions, clicks, fallbacks, decisions };
  }

  // ─────────────────────────── Canary Readiness (Phase 7) ───────────────────────────
  async canaryReadiness(): Promise<any> {
    const items = await this.readiness.items();
    const by = (key: string) => items.find((i) => i.key === key);
    const pick = (label: string, keys: string[]): { axis: string; status: ReadyStatus; note: string } => {
      const parts = keys.map((k) => by(k)).filter(Boolean) as any[];
      const status: ReadyStatus = parts.some((p) => p.status === 'BLOCKED') ? 'BLOCKED'
        : parts.some((p) => p.status === 'WARNING') ? 'WARNING' : 'READY';
      return { axis: label, status, note: parts.map((p) => p.note).join(' ') || '—' };
    };

    // Performance : latence moyenne de calcul du placement (interne) sous seuil.
    const perf = await this.one(`SELECT AVG(compute_ms) AS avg_ms, MAX(compute_ms) AS max_ms
      FROM mazadtn.growth_placement_history WHERE placement_key=$1 AND decision<>'disabled' AND ${this.win(7)}`, [this.HP]);
    const avgMs = Math.round(this.num(perf.avg_ms));
    const maxMs = Math.round(this.num(perf.max_ms));
    const perfStatus: ReadyStatus = maxMs > 1500 ? 'WARNING' : 'READY'; // aucune donnée → READY (0 ms)

    const axes = [
      pick('Recommendations', ['recommendations', 'cache']),
      pick('Homepage', ['homepage']),
      pick('Placement', ['placement']),
      pick('Telemetry', ['telemetry']),
      pick('Feature Flags', ['feature_flags', 'experiments']),
      pick('SEO', ['seo']),
      { axis: 'Performance', status: perfStatus, note: `latence calcul moy ${avgMs} ms / max ${maxMs} ms (seuil 1500 ms)` },
    ];
    const blocked = axes.filter((a) => a.status === 'BLOCKED').length;
    const warning = axes.filter((a) => a.status === 'WARNING').length;
    const verdict = blocked > 0 ? 'NO_GO' : warning > 0 ? 'GO_WITH_RESERVES' : 'GO';
    return { axes, summary: { total: axes.length, blocked, warning }, verdict };
  }
}
