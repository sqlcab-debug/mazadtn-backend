import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EXPERIMENT_METRICS } from '../growth-experiments.constants';

/**
 * ExperimentMetricsService — métriques INTERNES (Phase 7). En G1.4A, seule l'`exposure`
 * (répartition des affectations) est dérivable sans coupler le métier ; les autres métriques
 * (ctr/conversion/revenue/…) nécessitent le câblage des consommateurs (sprint futur) et sont
 * initialisées à 0 dans la structure. Persiste dans growth_experiment_metrics. Ne lève jamais.
 */
@Injectable()
export class ExperimentMetricsService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private async q(sql: string, params: any[] = []): Promise<any[]> {
    try { return (await this.ds.query(sql, params)) ?? []; } catch { return []; }
  }

  /** Calcule et persiste les métriques d'une expérience (par variante). */
  async compute(experimentId: string): Promise<Record<string, any>> {
    // Exposure = nombre de sujets dans le trafic, par variante.
    const exposure = await this.q(
      `SELECT variant_key, COUNT(*) FILTER (WHERE in_traffic) AS exposed, COUNT(*) AS total
       FROM mazadtn.growth_experiment_assignments WHERE experiment_id=$1 GROUP BY variant_key`,
      [experimentId]);

    const out: Record<string, any> = { exposure: {} };
    for (const r of exposure) {
      const v = r.variant_key;
      out.exposure[v] = Number(r.exposed ?? 0);
      await this.persist(experimentId, v, 'exposure', Number(r.exposed ?? 0));
      // Les autres métriques restent à 0 tant que les consommateurs ne sont pas câblés.
      for (const m of EXPERIMENT_METRICS) {
        if (m === 'exposure') continue;
        await this.persist(experimentId, v, m, 0);
      }
    }
    return out;
  }

  private async persist(expId: string, variant: string, metric: string, value: number) {
    try {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_experiment_metrics (experiment_id, variant_key, metric_key, value) VALUES ($1,$2,$3,$4)`,
        [expId, variant, metric, value]);
    } catch { /* non bloquant */ }
  }

  /** Dernière valeur d'une métrique (toutes variantes confondues) — pour les guard rails. */
  async latestValue(experimentId: string, metricKey: string): Promise<number | null> {
    const rows = await this.q(
      `SELECT value FROM mazadtn.growth_experiment_metrics
       WHERE experiment_id=$1 AND metric_key=$2 ORDER BY computed_at DESC LIMIT 1`, [experimentId, metricKey]);
    return rows?.length ? Number(rows[0].value) : null;
  }
}
