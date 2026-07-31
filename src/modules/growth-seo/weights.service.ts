import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { DEFAULT_SEO_WEIGHTS } from './growth-seo.constants';

export interface SeoParams {
  weights: Record<string, number>;
  popularityNorm: number;
  volumeNorm: number;
  interestNorm: number;
  freshnessTauDays: number;
}

/**
 * SeoWeightsService — poids & paramètres CONFIGURABLES (growth_seo_weights, seedée).
 * Le moteur ne code aucune valeur en dur : il lit la table, repli sur les défauts. Cache 5 s.
 */
@Injectable()
export class SeoWeightsService {
  private cache: { at: number; map: Map<string, number> } | null = null;
  private readonly TTL_MS = 5000;
  private static readonly DEFAULTS = new Map<string, number>(DEFAULT_SEO_WEIGHTS.map((w) => [w.key, w.weight]));

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private async load(): Promise<Map<string, number>> {
    const now = Date.now();
    if (this.cache && now - this.cache.at < this.TTL_MS) return this.cache.map;
    const map = new Map<string, number>(SeoWeightsService.DEFAULTS);
    try {
      const rows = await this.ds.query(`SELECT key, weight FROM mazadtn.growth_seo_weights`);
      for (const r of rows ?? []) map.set(String(r.key), Number(r.weight));
    } catch {
      /* défauts */
    }
    this.cache = { at: now, map };
    return map;
  }

  async params(): Promise<SeoParams> {
    const map = await this.load();
    const g = (k: string, d: number) => {
      const v = map.get(k);
      return v != null && !Number.isNaN(v) ? v : d;
    };
    const weights: Record<string, number> = {};
    for (const [k, v] of map) if (k.startsWith('weight.')) weights[k] = v;
    return {
      weights,
      popularityNorm: g('param.popularity.norm', 200),
      volumeNorm: g('param.volume.norm', 50),
      interestNorm: g('param.interest.norm', 100),
      freshnessTauDays: g('param.freshness.tauDays', 30),
    };
  }

  list() {
    return this.ds.query(
      `SELECT key, weight, category, description, updated_at FROM mazadtn.growth_seo_weights ORDER BY category, key`,
    );
  }

  invalidate(): void {
    this.cache = null;
  }
}
