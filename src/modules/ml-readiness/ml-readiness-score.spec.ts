import { computeMLReadiness, ReadinessScoreInputs, READINESS_WEIGHTS } from './ml-readiness-score';

const rich: ReadinessScoreInputs = {
  sampleCount: 900, positiveLabels: 400, negativeLabels: 400, historyDays: 300,
  missingnessByFeature: { a: 0.05 }, attributionCoveragePct: 70, featureCoveragePct: 90,
  labelCoveragePct: 90, freshnessOk: true, schemaConsistent: true,
  leakageSafe: true, operationalSafe: true, businessValue: 80,
};
const poor: ReadinessScoreInputs = {
  sampleCount: 20, positiveLabels: 3, negativeLabels: 17, historyDays: 15,
  missingnessByFeature: { a: 0.8 }, attributionCoveragePct: 5, featureCoveragePct: 30,
  labelCoveragePct: 20, freshnessOk: false, schemaConsistent: true,
  leakageSafe: true, operationalSafe: true, businessValue: 80,
};

describe('computeMLReadiness (§66-69)', () => {
  it('déterministe', () => { expect(computeMLReadiness(rich)).toEqual(computeMLReadiness(rich)); });
  it('9 dimensions', () => { expect(computeMLReadiness(rich).dimensions.length).toBe(Object.keys(READINESS_WEIGHTS).length); });
  it('données riches → score haut, READY', () => {
    const r = computeMLReadiness(rich);
    expect(r.score).toBeGreaterThanOrEqual(75);
    expect(r.status).toBe('READY');
  });
  it('données pauvres → NOT_READY + blockers + next steps', () => {
    const r = computeMLReadiness(poor);
    expect(r.status).toBe('NOT_READY');
    expect(r.blockingIssues.length).toBeGreaterThan(0);
    expect(r.recommendedNextSteps.length).toBeGreaterThan(0);
  });
  it('fuite → blocking TEMPORAL_LEAKAGE + NOT_READY', () => {
    const r = computeMLReadiness({ ...rich, leakageSafe: false });
    expect(r.blockingIssues).toContain('TEMPORAL_LEAKAGE');
    expect(r.status).toBe('NOT_READY');
  });
});
