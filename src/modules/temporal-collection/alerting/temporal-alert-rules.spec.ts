import { evaluateTemporalAlerts, temporalHealthFrom } from './temporal-alert-rules';
import { temporalAlertFingerprint } from './temporal-alert-fingerprint';
import { DEFAULT_TEMPORAL_ALERT_CONFIG as CFG } from './temporal-alert.constants';
import { TemporalCycleReport } from './temporal-alert.types';

const HOUR = 3600000;
const base = (o: Partial<TemporalCycleReport> = {}): TemporalCycleReport => ({
  environment: 'test', component: 'temporal-collector', collectorEnabled: true, schedulerEnabled: true,
  scheduledAtMs: 0, startedAtMs: 0, endedAtMs: 0, durationMs: 1000, intervalMs: 30 * 60000,
  eligibleLots: 10, processedLots: 10, created: 10, skipped: 0, failures: 0,
  failuresInWindow: 0, qualityInconsistentStaleRatio: 0, counterRegressions: 0,
  coverageGapMinutes: 0, driftMs: 0, overlap: false, minutesSinceLastSuccess: 0, ...o,
});
const active = (conds: any[], type: string) => conds.find((c) => c.type === type)?.active;

describe('evaluateTemporalAlerts (§4-§13)', () => {
  it('cycle sain → aucune alerte active', () => {
    const c = evaluateTemporalAlerts(base());
    expect(c.filter((x) => x.active)).toHaveLength(0);
  });

  it('§35 collector OFF volontaire → PAS de COLLECTION_STOPPED', () => {
    const c = evaluateTemporalAlerts(base({ collectorEnabled: false, minutesSinceLastSuccess: 10000 }));
    expect(active(c, 'TEMPORAL_COLLECTION_STOPPED')).toBe(false);
  });
  it('§34 collecte attendue mais aucun succès depuis longtemps → COLLECTION_STOPPED', () => {
    const c = evaluateTemporalAlerts(base({ minutesSinceLastSuccess: 10000 }));
    expect(active(c, 'TEMPORAL_COLLECTION_STOPPED')).toBe(true);
  });

  it('§36 failures repeated : sous le seuil = non, au seuil = oui', () => {
    expect(active(evaluateTemporalAlerts(base({ failuresInWindow: CFG.failureThreshold - 1 })), 'SNAPSHOT_FAILURE_REPEATED')).toBe(false);
    expect(active(evaluateTemporalAlerts(base({ failuresInWindow: CFG.failureThreshold })), 'SNAPSHOT_FAILURE_REPEATED')).toBe(true);
  });

  it('§37 data quality dégradée au-dessus du ratio', () => {
    expect(active(evaluateTemporalAlerts(base({ qualityInconsistentStaleRatio: CFG.staleRatioThreshold + 0.1 })), 'DATA_QUALITY_DEGRADED')).toBe(true);
    expect(active(evaluateTemporalAlerts(base({ qualityInconsistentStaleRatio: 0.1 })), 'DATA_QUALITY_DEGRADED')).toBe(false);
  });

  it('§38 counter regression → alerte (détails sans PII)', () => {
    const c = evaluateTemporalAlerts(base({ counterRegressions: 2 }));
    const cond = c.find((x) => x.type === 'COUNTER_REGRESSION')!;
    expect(cond.active).toBe(true);
    expect(JSON.stringify(cond.details)).not.toMatch(/email|phone|lot-/i);
  });

  it('§39 coverage gap > seuil', () => {
    expect(active(evaluateTemporalAlerts(base({ coverageGapMinutes: CFG.coverageGapMinutes + 1 })), 'TEMPORAL_COVERAGE_GAP')).toBe(true);
  });
  it('§40 scheduler drift > seuil', () => {
    expect(active(evaluateTemporalAlerts(base({ driftMs: CFG.driftMs + 1 })), 'SCHEDULER_DRIFT_HIGH')).toBe(true);
  });
  it('§41 cycle overlap', () => {
    expect(active(evaluateTemporalAlerts(base({ overlap: true })), 'TEMPORAL_CYCLE_OVERLAP')).toBe(true);
  });
  it('§42 cycle too slow (durée/intervalle > ratio)', () => {
    expect(active(evaluateTemporalAlerts(base({ durationMs: 20 * 60000, intervalMs: 30 * 60000 })), 'TEMPORAL_CYCLE_TOO_SLOW')).toBe(true);
    expect(active(evaluateTemporalAlerts(base({ durationMs: 1000, intervalMs: 30 * 60000 })), 'TEMPORAL_CYCLE_TOO_SLOW')).toBe(false);
  });

  it('déterministe', () => {
    expect(evaluateTemporalAlerts(base({ overlap: true }))).toEqual(evaluateTemporalAlerts(base({ overlap: true })));
  });

  it('santé : HEALTHY / DEGRADED / CRITICAL / DISABLED', () => {
    expect(temporalHealthFrom(evaluateTemporalAlerts(base()), true, true)).toBe('HEALTHY');
    expect(temporalHealthFrom(evaluateTemporalAlerts(base({ coverageGapMinutes: 10000 })), true, true)).toBe('DEGRADED');
    expect(temporalHealthFrom(evaluateTemporalAlerts(base({ overlap: true })), true, true)).toBe('CRITICAL');
    expect(temporalHealthFrom(evaluateTemporalAlerts(base()), false, false)).toBe('DISABLED');
  });
});

describe('temporalAlertFingerprint (§16 dedup stable)', () => {
  it('stable : mêmes (type,env,component,scope) → même fingerprint', () => {
    expect(temporalAlertFingerprint('COUNTER_REGRESSION', 'prod', 'temporal-collector', 'collector'))
      .toBe(temporalAlertFingerprint('COUNTER_REGRESSION', 'PROD', 'temporal-collector', 'collector'));
  });
  it('différent par type', () => {
    expect(temporalAlertFingerprint('COUNTER_REGRESSION', 'prod', 'temporal-collector', 'collector'))
      .not.toBe(temporalAlertFingerprint('SCHEDULER_DRIFT_HIGH', 'prod', 'temporal-collector', 'collector'));
  });
});
