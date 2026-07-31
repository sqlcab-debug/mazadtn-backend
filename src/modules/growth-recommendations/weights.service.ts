import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { DEFAULT_RECO_WEIGHTS } from './growth-recommendations.constants';

export interface RecoParams {
  weights: Record<string, number>;
  recencyTauDays: number;
  saleFreshnessTauDays: number;
  popularityNorm: number;
  ttlSeconds: number;
  candidatesMax: number;
  resultsMax: number;
}

/**
 * RecommendationWeightsService — poids & paramètres CONFIGURABLES
 * (growth_recommendation_weights, seedée). Le moteur ne code AUCUNE valeur en dur :
 * il lit la table avec repli sur les défauts. Cache court (5 s).
 */
@Injectable()
export class RecommendationWeightsService {
  private cache: { at: number; map: Map<string, number> } | null = null;
  private readonly TTL_MS = 5000;
  private static readonly DEFAULTS = new Map<string, number>(DEFAULT_RECO_WEIGHTS.map((w) => [w.key, w.weight]));

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private async load(): Promise<Map<string, number>> {
    const now = Date.now();
    if (this.cache && now - this.cache.at < this.TTL_MS) return this.cache.map;
    const map = new Map<string, number>(RecommendationWeightsService.DEFAULTS);
    try {
      const rows = await this.ds.query(`SELECT key, weight FROM mazadtn.growth_recommendation_weights`);
      for (const r of rows ?? []) map.set(String(r.key), Number(r.weight));
    } catch {
      /* repli sur défauts */
    }
    this.cache = { at: now, map };
    return map;
  }

  async params(): Promise<RecoParams> {
    const map = await this.load();
    const g = (k: string, d: number) => {
      const v = map.get(k);
      return v != null && !Number.isNaN(v) ? v : d;
    };
    const weights: Record<string, number> = {};
    for (const [k, v] of map) if (k.startsWith('weight.')) weights[k] = v;
    return {
      weights,
      recencyTauDays: g('param.recency.tauDays', 21),
      saleFreshnessTauDays: g('param.saleFreshness.tauDays', 30),
      popularityNorm: g('param.popularity.norm', 50),
      ttlSeconds: g('param.cache.ttlSeconds', 900),
      candidatesMax: g('param.candidates.max', 300),
      resultsMax: g('param.results.max', 20),
    };
  }

  list() {
    return this.ds.query(
      `SELECT key, weight, category, description, updated_at
       FROM mazadtn.growth_recommendation_weights ORDER BY category, key`,
    );
  }

  invalidate(): void {
    this.cache = null;
  }
}
