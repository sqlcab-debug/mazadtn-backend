import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GrowthConfigService } from '../growth-foundations/config/growth-config.service';
import { FeatureDecisionService } from '../growth-experiments/engine/feature-decision.service';
import { PlacementService } from '../growth-placements/engine/placement.service';
import { RecommendationService } from '../growth-recommendations/engine/recommendation.service';
import { RecoScope } from '../growth-recommendations/growth-recommendations.constants';

interface StageResult {
  stage: string;
  ok: boolean;
  latencyMs: number;
  detail?: string;
  error?: string;
}

/**
 * PipelineValidationService — valide chaque étape du pipeline Growth (Phase 4) :
 * Placement → FeatureDecision → Recommendation Core → Interest Graph → Fallback → Telemetry
 * → Dashboard. Mesure latence + erreurs. LECTURE SEULE (probes non destructives, contexte
 * anonyme). Ne lève jamais.
 */
@Injectable()
export class PipelineValidationService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly feature: FeatureDecisionService,
    private readonly placement: PlacementService,
    private readonly reco: RecommendationService,
  ) {}

  private async timed(stage: string, fn: () => Promise<string>): Promise<StageResult> {
    const t0 = Date.now();
    try {
      const detail = await fn();
      return { stage, ok: true, latencyMs: Date.now() - t0, detail };
    } catch (e: any) {
      return { stage, ok: false, latencyMs: Date.now() - t0, error: e?.message || 'error' };
    }
  }

  private async count(sql: string): Promise<number> {
    try { const r = await this.ds.query(sql); return Number(r?.[0]?.n ?? 0); } catch { return -1; }
  }

  async validate(): Promise<any> {
    const stages: StageResult[] = [];

    stages.push(await this.timed('config_gate', async () => {
      const g = await this.config.isEnabled();
      const p = await this.config.isPlacementsEnabled();
      return `growth=${g} placements=${p}`;
    }));

    stages.push(await this.timed('feature_decision', async () => {
      const d = await this.feature.decide('homepage_recommended', {});
      return `enabled=${d.enabled} variant=${d.variant} reason=${d.reason}`;
    }));

    stages.push(await this.timed('placement_engine', async () => {
      const r = await this.placement.resolve('homepage.recommended', {});
      return `disabled=${r.disabled} decision=${r.decision} items=${r.items.length}`;
    }));

    stages.push(await this.timed('recommendation_core', async () => {
      const r = await this.reco.recommendAnonymous(RecoScope.LOTS);
      return `items=${r?.items?.length ?? 0} disabled=${!!r?.disabled}`;
    }));

    stages.push(await this.timed('interest_graph', async () => {
      const n = await this.count(`SELECT COUNT(*) AS n FROM mazadtn.growth_interest_scores`);
      return `interest_scores=${n}`;
    }));

    stages.push(await this.timed('fallback_catalog', async () => {
      const n = await this.count(`SELECT COUNT(*) AS n FROM mazadtn.lots WHERE deleted_at IS NULL AND status IN ('active','upcoming')`);
      return `lots_actifs=${n}`;
    }));

    stages.push(await this.timed('telemetry', async () => {
      const n = await this.count(`SELECT COUNT(*) AS n FROM mazadtn.growth_placement_telemetry`);
      return `telemetry_rows=${n}`;
    }));

    stages.push(await this.timed('dashboard', async () => {
      const n = await this.count(`SELECT COUNT(*) AS n FROM mazadtn.growth_placement_history`);
      return `placement_history=${n}`;
    }));

    const totalMs = stages.reduce((s, x) => s + x.latencyMs, 0);
    const maxMs = stages.reduce((m, x) => Math.max(m, x.latencyMs), 0);
    return { stages, totalMs, maxMs, allOk: stages.every((s) => s.ok), stagesCount: stages.length };
  }
}
