import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * PlacementsDashboardService — observabilité (lecture seule). Dérive des tables
 * growth_placement(s)_*. Aucune PII (identifiants + compteurs).
 */
@Injectable()
export class PlacementsDashboardService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private async q(sql: string, params: any[] = []): Promise<any[]> {
    try { return (await this.ds.query(sql, params)) ?? []; } catch { return []; }
  }

  async overview() {
    const r = (await this.q(
      `SELECT
         (SELECT COUNT(*) FROM mazadtn.growth_placements) AS placements,
         (SELECT COUNT(*) FROM mazadtn.growth_placement_rules WHERE active) AS rules,
         (SELECT COUNT(*) FROM mazadtn.growth_placement_slots) AS slots,
         (SELECT COUNT(*) FROM mazadtn.growth_placement_history) AS resolutions,
         (SELECT COUNT(*) FROM mazadtn.growth_placement_history WHERE decision='shown') AS shown,
         (SELECT COUNT(*) FROM mazadtn.growth_placement_history WHERE decision='fallback') AS fallback,
         (SELECT COUNT(*) FROM mazadtn.growth_placement_history WHERE decision='disabled') AS disabled`))?.[0] ?? {};
    const num = (v: any) => Number(v ?? 0);
    const resolutions = num(r.resolutions);
    return {
      placements: num(r.placements), rules: num(r.rules), slots: num(r.slots),
      resolutions, shown: num(r.shown), fallback: num(r.fallback), disabled: num(r.disabled),
      fallbackRate: resolutions ? +(num(r.fallback) / resolutions).toFixed(3) : 0,
      coverageRate: resolutions ? +((num(r.shown) + num(r.fallback)) / resolutions).toFixed(3) : 0,
    };
  }

  byDecision() {
    return this.q(`SELECT decision, COUNT(*) AS n FROM mazadtn.growth_placement_history GROUP BY decision ORDER BY n DESC`);
  }

  byPlacement() {
    return this.q(
      `SELECT placement_key, COUNT(*) AS resolutions,
              COUNT(*) FILTER (WHERE decision='shown') AS shown,
              COUNT(*) FILTER (WHERE decision='fallback') AS fallback,
              COUNT(*) FILTER (WHERE decision='disabled') AS disabled,
              ROUND(AVG(compute_ms)) AS avg_ms
       FROM mazadtn.growth_placement_history GROUP BY placement_key ORDER BY resolutions DESC`);
  }

  bySource() {
    return this.q(`SELECT source, COUNT(*) AS n FROM mazadtn.growth_placement_history WHERE source IS NOT NULL GROUP BY source ORDER BY n DESC`);
  }

  recentHistory(limit = 50) {
    return this.q(
      `SELECT placement_key, decision, variant, item_count, source, compute_ms, created_at
       FROM mazadtn.growth_placement_history ORDER BY created_at DESC LIMIT $1`, [Math.min(limit, 200)]);
  }

  async full() {
    const [overview, byDecision, byPlacement, bySource] = await Promise.all([
      this.overview(), this.byDecision(), this.byPlacement(), this.bySource()]);
    return { overview, byDecision, byPlacement, bySource };
  }
}
