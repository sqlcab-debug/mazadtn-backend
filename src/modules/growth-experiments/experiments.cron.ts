import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GrowthConfigService } from '../growth-foundations/config/growth-config.service';
import { GuardrailsService } from './guardrails/guardrails.service';
import { ExperimentMetricsService } from './metrics/experiment-metrics.service';

/**
 * ExperimentsCron — évaluation périodique des garde-fous + rafraîchissement des métriques
 * des expériences « running » (shadow). GATE : `growth.enabled` + `growth.experiments.enabled`.
 * OFF → no-op immédiat (inerte). En arrière-plan, aucun impact métier. Ne lève jamais.
 */
@Injectable()
export class ExperimentsCron {
  private readonly logger = new Logger('ExperimentsCron');

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly guardrails: GuardrailsService,
    private readonly metrics: ExperimentMetricsService,
  ) {}

  // Toutes les 5 minutes.
  @Cron('0 */5 * * * *')
  async tick(): Promise<void> {
    try {
      if (!(await this.config.isEnabled())) return;
      if (!(await this.config.isExperimentsEnabled())) return;
      const running = await this.ds.query(`SELECT id FROM mazadtn.growth_experiments WHERE status='running'`).catch(() => []);
      for (const r of running ?? []) {
        await this.metrics.compute(r.id);
        await this.guardrails.evaluate(r.id);
      }
      if (running?.length) this.logger.log(`[Experiments] tick : ${running.length} expérience(s) évaluée(s)`);
    } catch (e: any) {
      this.logger.warn(`tick échec (non bloquant): ${e?.message}`);
    }
  }
}
