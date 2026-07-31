import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ExperimentService } from '../engine/experiment.service';
import { ExperimentMetricsService } from '../metrics/experiment-metrics.service';
import { GuardrailAction, GuardrailDirection } from '../growth-experiments.constants';

export interface GuardrailBreach {
  metricKey: string;
  value: number;
  threshold: number;
  direction: string;
  action: string;
}

/**
 * GuardrailsService — seuils automatiques (Phase 6). Évalue les garde-fous d'une expérience ;
 * si un seuil est dépassé → **rollback automatique** (repli control) ou pause. En G1.4A les
 * métriques réelles sont quasi vides → aucun déclenchement en pratique, mais la mécanique est
 * fonctionnelle et testée. Ne lève jamais.
 */
@Injectable()
export class GuardrailsService {
  private readonly logger = new Logger('Guardrails');

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly experiments: ExperimentService,
    private readonly metrics: ExperimentMetricsService,
  ) {}

  /** Décision PURE : un seuil est-il franchi ? */
  isBreached(value: number, threshold: number, direction: string): boolean {
    return direction === GuardrailDirection.BELOW ? value < threshold : value > threshold;
  }

  /** Évalue les garde-fous d'une expérience et déclenche l'action si nécessaire. */
  async evaluate(experimentId: string, actorId: string | null = null): Promise<{ breaches: GuardrailBreach[]; action: string | null }> {
    const breaches: GuardrailBreach[] = [];
    let action: string | null = null;
    try {
      const rails = await this.ds.query(
        `SELECT id, metric_key, threshold, direction, action FROM mazadtn.growth_experiment_guardrails WHERE experiment_id=$1`,
        [experimentId]);
      for (const g of rails ?? []) {
        const value = await this.metrics.latestValue(experimentId, g.metric_key);
        if (value == null) continue;
        if (this.isBreached(value, Number(g.threshold), g.direction)) {
          breaches.push({ metricKey: g.metric_key, value, threshold: Number(g.threshold), direction: g.direction, action: g.action });
          await this.ds.query(
            `UPDATE mazadtn.growth_experiment_guardrails SET triggered_at=NOW(), last_value=$2 WHERE id=$1`, [g.id, value]);
        }
      }
      if (breaches.length) {
        const worst = breaches.find((b) => b.action === GuardrailAction.ROLLBACK) ?? breaches[0];
        if (worst.action === GuardrailAction.ROLLBACK) {
          await this.experiments.rollback(experimentId, `guardrail:${worst.metricKey}`, actorId);
          action = 'rollback';
        } else {
          await this.experiments.pause(experimentId, actorId).catch(() => undefined);
          action = 'pause';
        }
      }
    } catch (e: any) {
      this.logger.warn(`evaluate(${experimentId}) échec (non bloquant): ${e?.message}`);
    }
    return { breaches, action };
  }

  /** Évalue les garde-fous de toutes les expériences « running ». */
  async evaluateAllRunning(): Promise<number> {
    let n = 0;
    try {
      const running = await this.ds.query(`SELECT id FROM mazadtn.growth_experiments WHERE status='running'`);
      for (const r of running ?? []) { await this.evaluate(r.id); n++; }
    } catch { /* non bloquant */ }
    return n;
  }
}
