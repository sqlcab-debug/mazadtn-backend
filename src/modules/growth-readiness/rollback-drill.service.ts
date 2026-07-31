import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { FeatureDecisionService } from '../growth-experiments/engine/feature-decision.service';
import { GrowthGovernanceService, GrowthActor } from '../growth-engine/governance/growth-governance.service';

/**
 * RollbackDrillService — exercice activation ↔ rollback chronométré (Phase 8). Opère sur une
 * expérience DÉDIÉE `readiness_drill` : AUCUN placement ne référence sa feature → AUCUN
 * utilisateur affecté, même en prod. Objectif : rollback < 30 s. Ne lève jamais.
 */
@Injectable()
export class RollbackDrillService {
  private readonly logger = new Logger('RollbackDrill');
  private readonly KEY = 'readiness_drill';

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly feature: FeatureDecisionService,
    private readonly governance: GrowthGovernanceService,
  ) {}

  private async q(sql: string, params: any[] = []): Promise<any[]> {
    try { return (await this.ds.query(sql, params)) ?? []; } catch { return []; }
  }

  private async setState(status: string, traffic: number): Promise<void> {
    await this.q(
      `UPDATE mazadtn.growth_experiments SET status=$2, traffic_percent=$3, updated_at=NOW(),
         started_at=CASE WHEN $2='running' THEN COALESCE(started_at, NOW()) ELSE started_at END
       WHERE key=$1`, [this.KEY, status, traffic]);
  }

  /** Cycles activation→rollback chronométrés. */
  async run(cycles = 2, actor?: GrowthActor): Promise<any> {
    const exists = await this.q(`SELECT 1 FROM mazadtn.growth_experiments WHERE key=$1 LIMIT 1`, [this.KEY]);
    if (!exists.length) {
      return { error: 'drill_experiment_missing', note: 'Seed readiness_drill absent — relancer les migrations.' };
    }
    const results: Array<{ cycle: number; activationMs: number; rollbackMs: number; activated: boolean; rolledBack: boolean }> = [];
    try {
      for (let c = 1; c <= Math.max(1, Math.min(cycles, 5)); c++) {
        // Activation : running + 1 %.
        let t0 = Date.now();
        await this.setState('running', 1);
        const dOn = await this.feature.decide(this.KEY, { userId: `drill-${c}` });
        const activationMs = Date.now() - t0;

        // Rollback : paused → le prochain decide retombe sur control immédiatement.
        t0 = Date.now();
        await this.setState('paused', 0);
        const dOff = await this.feature.decide(this.KEY, { userId: `drill-${c}` });
        const rollbackMs = Date.now() - t0;

        results.push({
          cycle: c, activationMs, rollbackMs,
          activated: dOn.experimentKey === this.KEY,
          rolledBack: dOff.reason === 'no_running_experiment' || dOff.variant === 'control',
        });
      }
    } finally {
      // Toujours remettre en draft/0 % (inerte).
      await this.setState('draft', 0);
    }

    const maxRollback = results.reduce((m, r) => Math.max(m, r.rollbackMs), 0);
    const maxActivation = results.reduce((m, r) => Math.max(m, r.activationMs), 0);
    const summary = {
      cycles: results.length,
      maxActivationMs: maxActivation, maxRollbackMs: maxRollback,
      under30s: maxRollback < 30000 && maxActivation < 30000,
      allRolledBack: results.every((r) => r.rolledBack),
    };
    await this.governance.record('rollback_drill', actor || {}, this.KEY, summary);
    return { results, summary };
  }
}
