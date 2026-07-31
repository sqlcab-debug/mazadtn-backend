import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GrowthConfigService } from '../../growth-foundations/config/growth-config.service';
import { FeatureDecisionService } from '../../growth-experiments/engine/feature-decision.service';
import type { SubjectContext } from '../../growth-experiments/growth-experiments.constants';
import { RecommendationService } from '../../growth-recommendations/engine/recommendation.service';
import { RecoScope } from '../../growth-recommendations/growth-recommendations.constants';
import { PlacementFallbackService, PlacementItem } from './placement-fallback.service';
import {
  ContentType, DEFAULT_PLACEMENTS, HOMEPAGE_PLACEMENTS, PlacementDecision,
} from '../growth-placements.constants';

export interface PlacementResult {
  placementKey: string;
  disabled: boolean;
  decision: PlacementDecision;
  variant: string;
  reason: string;
  type: string;
  size: number;
  source: string | null;
  items: PlacementItem[];
  experimentKey?: string | null;
  shadow: boolean;
}

interface PlacementDef {
  key: string; name: string; scope: string; content_type: string;
  size: number; priority: number; feature_key: string; fallback: string;
}

/**
 * PlacementService — SEULE couche autorisée à décider OÙ/QUOI/COMBIEN afficher (Phase 3).
 *
 * Pour un placement : GATE plateforme → **FeatureDecision** (contrôle par flag/expérience) →
 * **Recommendation Core** (contenu) → **fallback** (catalogue). Variation par dimension
 * (segment/langue/appareil/campagne/expérience/saison) via règles, SANS toucher le frontend.
 * SHADOW : tant que le flag est OFF ou la feature en control → `disabled=true`, aucun item →
 * aucun changement visible. Ne connaît pas React. Ne lève jamais.
 */
@Injectable()
export class PlacementService {
  private readonly logger = new Logger('Placement');
  private defCache: { at: number; map: Map<string, PlacementDef> } | null = null;
  private readonly TTL_MS = 5000;
  private readonly stats = { resolved: 0, shown: 0, fallback: 0, disabled: 0, errors: 0 };

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly feature: FeatureDecisionService,
    private readonly reco: RecommendationService,
    private readonly fallback: PlacementFallbackService,
  ) {}

  getStats() {
    return { ...this.stats };
  }

  private async q(sql: string, params: any[] = []): Promise<any[]> {
    try { return (await this.ds.query(sql, params)) ?? []; } catch { return []; }
  }

  /** Charge les définitions de placement (DB → cache → défauts). */
  private async defs(): Promise<Map<string, PlacementDef>> {
    const now = Date.now();
    if (this.defCache && now - this.defCache.at < this.TTL_MS) return this.defCache.map;
    const map = new Map<string, PlacementDef>();
    for (const d of DEFAULT_PLACEMENTS) map.set(d.key, { ...d } as any);
    try {
      const rows = await this.q(`SELECT key, name, scope, content_type, size, priority, feature_key, fallback FROM mazadtn.growth_placements WHERE enabled = true`);
      for (const r of rows) map.set(r.key, r);
    } catch { /* défauts */ }
    this.defCache = { at: now, map };
    return map;
  }

  /** Applique les règles de variation (BONUS) → def effective. */
  private async applyRules(def: PlacementDef, ctx: SubjectContext): Promise<PlacementDef> {
    try {
      const rules = await this.q(
        `SELECT dimension, match_value, size_override, content_type_override, feature_key_override, fallback_override, priority
         FROM mazadtn.growth_placement_rules WHERE placement_key = $1 AND active = true ORDER BY priority ASC`,
        [def.key]);
      if (!rules.length) return def;
      const dimVal = (dim: string): string | null => {
        switch (dim) {
          case 'language': return ctx.language ?? null;
          case 'device': return ctx.device ?? null;
          case 'segment': return (ctx.segments && ctx.segments[0]) ?? null;
          default: return null; // campaign/experiment/season : via config/rule, non dérivés du ctx ici
        }
      };
      const eff = { ...def };
      for (const r of rules) {
        const v = dimVal(r.dimension);
        const matches = r.dimension === 'segment'
          ? (ctx.segments || []).includes(r.match_value)
          : (v != null && String(v).toLowerCase() === String(r.match_value).toLowerCase());
        if (matches) {
          if (r.size_override != null) eff.size = r.size_override;
          if (r.content_type_override) eff.content_type = r.content_type_override;
          if (r.feature_key_override) eff.feature_key = r.feature_key_override;
          if (r.fallback_override) eff.fallback = r.fallback_override;
          break; // première règle prioritaire
        }
      }
      return eff;
    } catch {
      return def;
    }
  }

  /** Résout un placement pour un sujet. Cœur du moteur. */
  async resolve(placementKey: string, ctx: SubjectContext = {}, opts: { contextId?: string } = {}): Promise<PlacementResult> {
    const t0 = Date.now();
    const base = (over: Partial<PlacementResult> = {}): PlacementResult => ({
      placementKey, disabled: true, decision: PlacementDecision.DISABLED, variant: 'control',
      reason: 'platform_off', type: 'lots', size: 0, source: null, items: [], shadow: true, ...over,
    });

    try {
      const def = (await this.defs()).get(placementKey);
      if (!def) return base({ reason: 'unknown_placement' });

      // 1) GATE plateforme.
      if (!(await this.config.isEnabled()) || !(await this.config.isPlacementsEnabled())) {
        this.stats.disabled++;
        await this.record(placementKey, ctx, PlacementDecision.DISABLED, 'control', 0, null, Date.now() - t0);
        return base({ type: def.content_type, size: def.size, reason: 'platform_off' });
      }

      // 2) Variation par dimension (règles).
      const eff = await this.applyRules(def, ctx);

      // 3) FeatureDecision (contrôle par flag/expérience).
      const decision = await this.feature.decide(eff.feature_key, ctx);
      if (!decision.enabled) {
        this.stats.disabled++;
        await this.record(placementKey, ctx, PlacementDecision.DISABLED, decision.variant, 0, null, Date.now() - t0);
        return base({ type: eff.content_type, size: eff.size, variant: decision.variant,
          reason: `feature_${decision.reason}`, experimentKey: decision.experimentKey });
      }

      // 4) Contenu via Recommendation Core.
      let items: PlacementItem[] = [];
      let source: string | null = null;
      const scope = eff.content_type === ContentType.SALES ? RecoScope.SALES : RecoScope.LOTS;
      const rec = ctx.userId
        ? await this.reco.recommend(ctx.userId, scope).catch(() => null)
        : await this.reco.recommendAnonymous(scope).catch(() => null);
      const recItems = rec?.items ?? [];
      if (recItems.length) {
        items = recItems.slice(0, eff.size).map((it: any): PlacementItem => ({
          itemType: scope === RecoScope.SALES ? 'sale' : 'lot',
          id: it.saleId || it.lotId, score: it.score, reason: 'recommandation',
        }));
        source = 'reco';
      }

      // 5) Fallback si vide.
      let decisionType = PlacementDecision.SHOWN;
      if (!items.length) {
        const fb = await this.fallback.resolve(eff.fallback, eff.size);
        items = fb.items;
        source = fb.source;
        decisionType = PlacementDecision.FALLBACK;
      }

      if (decisionType === PlacementDecision.SHOWN) this.stats.shown++; else this.stats.fallback++;
      this.stats.resolved++;

      await this.persistSlots(placementKey, ctx, items, source);
      await this.record(placementKey, ctx, decisionType, decision.variant, items.length, source, Date.now() - t0);

      return {
        placementKey, disabled: false, decision: decisionType, variant: decision.variant,
        reason: 'resolved', type: eff.content_type, size: eff.size, source, items,
        experimentKey: decision.experimentKey, shadow: true,
      };
    } catch (e: any) {
      this.stats.errors++;
      this.logger.warn(`resolve(${placementKey}) échec (non bloquant): ${e?.message}`);
      return base({ reason: 'error' });
    }
  }

  /** Résout tous les placements d'une portée (ex. homepage) en parallèle. */
  async resolveScope(keys: string[], ctx: SubjectContext = {}): Promise<Record<string, PlacementResult>> {
    const out: Record<string, PlacementResult> = {};
    await Promise.all(keys.map(async (k) => { out[k] = await this.resolve(k, ctx); }));
    return out;
  }

  resolveHomepage(ctx: SubjectContext = {}) {
    return this.resolveScope(HOMEPAGE_PLACEMENTS, ctx);
  }

  private async persistSlots(placementKey: string, ctx: SubjectContext, items: PlacementItem[], source: string | null): Promise<void> {
    try {
      const sk = String(ctx.userId || ctx.anonId || 'anon');
      await this.q(`DELETE FROM mazadtn.growth_placement_slots WHERE placement_key=$1 AND subject_key=$2`, [placementKey, sk]);
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        await this.q(
          `INSERT INTO mazadtn.growth_placement_slots (placement_key, subject_key, position, item_type, item_id, score, source)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [placementKey, sk, i, it.itemType, it.id, it.score ?? null, source]);
      }
    } catch { /* non bloquant */ }
  }

  private async record(placementKey: string, ctx: SubjectContext, decision: string, variant: string, itemCount: number, source: string | null, computeMs: number): Promise<void> {
    try {
      const sk = String(ctx.userId || ctx.anonId || 'anon');
      await this.q(
        `INSERT INTO mazadtn.growth_placement_history (placement_key, subject_key, decision, variant, item_count, source, compute_ms)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [placementKey, sk, decision, variant, itemCount, source, computeMs]);
    } catch { /* non bloquant */ }
  }

  /** Liste des définitions (admin/dashboard). */
  async list(): Promise<any[]> {
    const rows = await this.q(`SELECT key, name, scope, content_type, size, priority, feature_key, fallback, enabled FROM mazadtn.growth_placements ORDER BY priority ASC`);
    return rows.length ? rows : (DEFAULT_PLACEMENTS as any);
  }

  /** Recalcul admin : résout tous les placements en mode anonyme (shadow) + persiste. */
  async recalculate(): Promise<{ placements: number; shown: number; fallback: number; disabled: number }> {
    const before = { shown: this.stats.shown, fallback: this.stats.fallback, disabled: this.stats.disabled };
    const keys = (await this.list()).map((d) => d.key);
    for (const k of keys) await this.resolve(k, {});
    return {
      placements: keys.length,
      shown: this.stats.shown - before.shown,
      fallback: this.stats.fallback - before.fallback,
      disabled: this.stats.disabled - before.disabled,
    };
  }
}
