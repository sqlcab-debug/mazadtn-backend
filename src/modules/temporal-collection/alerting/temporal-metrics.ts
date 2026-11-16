import { Injectable } from '@nestjs/common';

/**
 * Observabilité temporelle (§25/§26) — compteurs/gauges en mémoire, labels SAFE uniquement
 * (environment/result/quality/alert_type/severity). JAMAIS de label PII/haute cardinalité
 * (email/userId/visitorId/sessionId/lotId/IP/URL). Exposés via snapshot() pour l'admin +
 * mapping CloudWatch (doc). Fail-open : n'échoue jamais.
 */
@Injectable()
export class TemporalMetrics {
  private c: Record<string, number> = {
    temporal_snapshot_total: 0,
    temporal_snapshot_failure_total: 0,
    temporal_lots_processed: 0,
    temporal_quality_issue_total: 0,
    temporal_cycle_total: 0,
    temporal_cycle_overlap_total: 0,
    temporal_alert_total: 0,
    temporal_alert_resolved_total: 0,
  };
  private g: Record<string, number | null> = {
    temporal_snapshot_latency_ms: null,
    temporal_cycle_duration_ms: null,
    temporal_scheduler_drift_ms: null,
    temporal_coverage_percent: null,
    temporal_alert_active: 0,
  };

  inc(key: string, by = 1): void { try { this.c[key] = (this.c[key] || 0) + by; } catch { /* fail-open */ } }
  set(key: string, value: number | null): void { try { this.g[key] = value; } catch { /* fail-open */ } }

  recordCycle(p: { durationMs: number; lots: number; created: number; failures: number; qualityIssues: number; driftMs: number | null; overlap: boolean; latencyPerLotMs: number | null }): void {
    try {
      this.inc('temporal_cycle_total');
      this.inc('temporal_snapshot_total', p.created);
      this.inc('temporal_lots_processed', p.lots);
      this.inc('temporal_snapshot_failure_total', p.failures);
      this.inc('temporal_quality_issue_total', p.qualityIssues);
      if (p.overlap) this.inc('temporal_cycle_overlap_total');
      this.set('temporal_cycle_duration_ms', p.durationMs);
      this.set('temporal_snapshot_latency_ms', p.latencyPerLotMs);
      this.set('temporal_scheduler_drift_ms', p.driftMs);
    } catch { /* fail-open */ }
  }

  /** Snapshot machine-readable (valeurs RUNTIME réelles, pas "implémenté"). */
  snapshot(): Record<string, number | null> {
    return { ...this.c, ...this.g };
  }
}
