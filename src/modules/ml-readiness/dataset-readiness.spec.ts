import { assessDatasetReadiness, DEFAULT_DATA_MINIMUMS } from './dataset-readiness';
import { DatasetReadinessInput } from './ml-readiness.types';

const good: DatasetReadinessInput = {
  sampleCount: 800, positiveLabels: 300, negativeLabels: 300, historyDays: 240,
  missingnessByFeature: { a: 0.05, b: 0.1 }, attributionCoveragePct: 60,
  featureCoveragePct: 90, labelCoveragePct: 90, freshnessOk: true, schemaConsistent: true,
};

describe('assessDatasetReadiness (§83)', () => {
  it('dataset vide → NOT_READY', () => {
    const r = assessDatasetReadiness({ ...good, sampleCount: 0, positiveLabels: 0, negativeLabels: 0, historyDays: 0 });
    expect(r.status).toBe('NOT_READY');
    expect(r.blockingIssues.some((b) => b.startsWith('INSUFFICIENT_SAMPLES'))).toBe(true);
  });
  it('petit dataset → NOT_READY', () => {
    expect(assessDatasetReadiness({ ...good, sampleCount: 30, positiveLabels: 10, negativeLabels: 20 }).status).toBe('NOT_READY');
  });
  it('labels manquants → blocking', () => {
    const r = assessDatasetReadiness({ ...good, positiveLabels: 0 });
    expect(r.blockingIssues.some((b) => b.includes('POSITIVE_LABELS'))).toBe(true);
  });
  it('missingness élevée → blocking', () => {
    const r = assessDatasetReadiness({ ...good, missingnessByFeature: { a: 0.9 } });
    expect(r.blockingIssues.some((b) => b.startsWith('FEATURE_MISSINGNESS_HIGH'))).toBe(true);
  });
  it('attribution faible → warning (PARTIALLY_READY)', () => {
    const r = assessDatasetReadiness({ ...good, attributionCoveragePct: 10 });
    expect(r.status).toBe('PARTIALLY_READY');
    expect(r.warnings.some((w) => w.startsWith('ATTRIBUTION_COVERAGE_LOW'))).toBe(true);
  });
  it('historique insuffisant → blocking', () => {
    expect(assessDatasetReadiness({ ...good, historyDays: 20 }).blockingIssues.some((b) => b.startsWith('INSUFFICIENT_HISTORY'))).toBe(true);
  });
  it('bon dataset → READY', () => {
    expect(assessDatasetReadiness(good).status).toBe('READY');
  });
  it('seuils par défaut justifiés & non nuls', () => {
    expect(DEFAULT_DATA_MINIMUMS.minSamples).toBeGreaterThanOrEqual(500);
    expect(DEFAULT_DATA_MINIMUMS.minPositiveLabels).toBeGreaterThanOrEqual(100);
  });
});
