import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * ExperimentsDashboardService — observabilité (lecture seule). Dérive des tables
 * growth_experiment(s)_*. Aucune PII (identifiants + compteurs).
 */
@Injectable()
export class ExperimentsDashboardService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private async q(sql: string, params: any[] = []): Promise<any[]> {
    try { return (await this.ds.query(sql, params)) ?? []; } catch { return []; }
  }

  async overview() {
    const byStatus = await this.q(
      `SELECT status, COUNT(*) AS n FROM mazadtn.growth_experiments GROUP BY status`);
    const totals = (await this.q(
      `SELECT
         (SELECT COUNT(*) FROM mazadtn.growth_experiments) AS experiments,
         (SELECT COUNT(*) FROM mazadtn.growth_experiments WHERE status='running') AS running,
         (SELECT COUNT(*) FROM mazadtn.growth_experiment_variants) AS variants,
         (SELECT COUNT(*) FROM mazadtn.growth_experiment_assignments) AS assignments,
         (SELECT COUNT(*) FROM mazadtn.growth_experiment_guardrails WHERE triggered_at IS NOT NULL) AS guardrails_triggered`))?.[0] ?? {};
    return {
      byStatus, experiments: Number(totals.experiments ?? 0), running: Number(totals.running ?? 0),
      variants: Number(totals.variants ?? 0), assignments: Number(totals.assignments ?? 0),
      guardrailsTriggered: Number(totals.guardrails_triggered ?? 0),
    };
  }

  /** Répartition globale par variante (toutes expériences). */
  distribution() {
    return this.q(
      `SELECT e.key AS experiment, a.variant_key, COUNT(*) AS subjects, COUNT(*) FILTER (WHERE a.in_traffic) AS in_traffic
       FROM mazadtn.growth_experiment_assignments a JOIN mazadtn.growth_experiments e ON e.id=a.experiment_id
       GROUP BY e.key, a.variant_key ORDER BY subjects DESC LIMIT 100`);
  }

  metrics(limit = 100) {
    return this.q(
      `SELECT e.key AS experiment, m.variant_key, m.metric_key, m.value, m.computed_at
       FROM mazadtn.growth_experiment_metrics m JOIN mazadtn.growth_experiments e ON e.id=m.experiment_id
       ORDER BY m.computed_at DESC LIMIT $1`, [Math.min(limit, 500)]);
  }

  guardrails() {
    return this.q(
      `SELECT e.key AS experiment, g.metric_key, g.threshold, g.direction, g.action, g.triggered_at, g.last_value
       FROM mazadtn.growth_experiment_guardrails g JOIN mazadtn.growth_experiments e ON e.id=g.experiment_id
       ORDER BY g.triggered_at DESC NULLS LAST LIMIT 100`);
  }

  rollbacks() {
    return this.q(
      `SELECT e.key AS experiment, h.from_status, h.to_status, h.reason, h.created_at
       FROM mazadtn.growth_experiment_history h JOIN mazadtn.growth_experiments e ON e.id=h.experiment_id
       WHERE h.reason LIKE 'rollback%' ORDER BY h.created_at DESC LIMIT 100`);
  }

  history(limit = 100) {
    return this.q(
      `SELECT e.key AS experiment, h.from_status, h.to_status, h.reason, h.created_at
       FROM mazadtn.growth_experiment_history h JOIN mazadtn.growth_experiments e ON e.id=h.experiment_id
       ORDER BY h.created_at DESC LIMIT $1`, [Math.min(limit, 300)]);
  }

  async full() {
    const [overview, distribution, guardrails, rollbacks] = await Promise.all([
      this.overview(), this.distribution(), this.guardrails(), this.rollbacks()]);
    return { overview, distribution, guardrails, rollbacks };
  }
}
