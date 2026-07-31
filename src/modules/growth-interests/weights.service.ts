import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { DEFAULT_SIGNAL_WEIGHTS } from './growth-interests.constants';

/**
 * WeightsService — source des poids & paramètres de calcul (growth_interest_weights).
 * Le moteur ne code AUCUNE valeur en dur : il lit la table (seedée par migration),
 * avec repli sur les défauts constants. Cache court (5 s) pour éviter les relectures.
 */
@Injectable()
export class WeightsService {
  private cache: { at: number; map: Map<string, number> } | null = null;
  private readonly TTL_MS = 5000;

  private static readonly DEFAULTS: Map<string, number> = new Map(
    DEFAULT_SIGNAL_WEIGHTS.map((w) => [w.key, w.weight]),
  );

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private async load(): Promise<Map<string, number>> {
    const now = Date.now();
    if (this.cache && now - this.cache.at < this.TTL_MS) return this.cache.map;
    const map = new Map<string, number>(WeightsService.DEFAULTS);
    try {
      const rows = await this.ds.query(`SELECT key, weight FROM mazadtn.growth_interest_weights`);
      for (const r of rows ?? []) map.set(String(r.key), Number(r.weight));
    } catch {
      /* repli sur défauts */
    }
    this.cache = { at: now, map };
    return map;
  }

  /** Poids d'une source de signal (ex. 'signal.bid.placed'). */
  async signalWeight(source: string): Promise<number> {
    const map = await this.load();
    return map.get(`signal.${source}`) ?? WeightsService.DEFAULTS.get(`signal.${source}`) ?? 1;
  }

  /** Paramètre de calcul (ex. 'decay.halfLifeDays', 'score.saturationK'). */
  async param(key: string, def: number): Promise<number> {
    const map = await this.load();
    const v = map.get(key);
    return v != null && !Number.isNaN(v) ? v : def;
  }

  /** Liste complète (admin/dashboard). */
  list() {
    return this.ds.query(
      `SELECT key, weight, category, description, updated_at
       FROM mazadtn.growth_interest_weights ORDER BY category, key`,
    );
  }

  invalidate(): void {
    this.cache = null;
  }
}
