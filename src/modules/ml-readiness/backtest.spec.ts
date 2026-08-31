import { runBacktest } from './backtest';
import { genSnapshots } from './test-fixtures';
import { RuleBasedDecisionModel } from './model/rule-based-decision-model';

const V = 'BIDDER_PROBABILITY_FEATURES_V1';
const L = 'LOT_GETS_BIDDER';

describe('runBacktest (§57-60, §98/§99)', () => {
  it('déterministe (§88)', () => {
    const a = runBacktest(genSnapshots(600, 'ml-wins'), V, L);
    const b = runBacktest(genSnapshots(600, 'ml-wins'), V, L);
    expect(a.verdict).toBe(b.verdict);
    expect(a.model?.precisionAtK).toBe(b.model?.precisionAtK);
    expect(a.datasetFingerprint).toBe(b.datasetFingerprint);
  });

  it('ACCEPTANCE F — le modèle NE bat PAS la baseline → KEEP_RULE_ENGINE', () => {
    const r = runBacktest(genSnapshots(600, 'ml-loses'), V, L);
    expect(r.status).toBe('OK');
    expect(r.verdict).toBe('KEEP_RULE_ENGINE');
  });

  it('ACCEPTANCE G — le modèle bat la baseline → ML_SHADOW_CANDIDATE (aucune activation)', () => {
    const r = runBacktest(genSnapshots(600, 'ml-wins'), V, L);
    expect(r.status).toBe('OK');
    expect(r.verdict).toBe('ML_SHADOW_CANDIDATE');
    expect(r.improvement?.delta ?? 0).toBeGreaterThanOrEqual(r.improvement!.thresholdToWin);
  });

  it('ACCEPTANCE A — données insuffisantes → INSUFFICIENT_DATA (aucun entraînement forcé)', () => {
    const r = runBacktest(genSnapshots(50, 'ml-wins'), V, L);
    expect(r.status).toBe('INSUFFICIENT_DATA');
    expect(r.verdict).toBe('INSUFFICIENT_DATA');
  });

  it('ACCEPTANCE B — fuite (finalBid) → NOT_RUN (dataset rejeté)', () => {
    const snaps = genSnapshots(600, 'ml-wins');
    (snaps[0].features as any).finalBid = 1;
    const r = runBacktest(snaps, V, L);
    expect(r.status).toBe('NOT_RUN');
    expect(r.leakageChecks.passed).toBe(false);
  });

  it('ACCEPTANCE D — baseline Rule Engine évaluée + métriques présentes', () => {
    const r = runBacktest(genSnapshots(600, 'ml-loses'), V, L);
    expect(r.rule).not.toBeNull();
    expect(r.rule!.precisionAtK).not.toBeNull();
    expect(r.rule!.rocAuc).not.toBeNull();
  });
});

describe('RuleBasedDecisionModel (§28 baseline déterministe)', () => {
  it('predict déterministe', () => {
    const m = new RuleBasedDecisionModel(['marketingReadiness', 'auctionPhaseCode', 'hoursRemaining', 'lotViews', 'favorites', 'registrationsSoFar', 'viewToRegistration', 'campaignExists', 'trackingQuality', 'categoryPriorBidderRate'], L);
    const x = [80, 2, 48, 5, 1, 2, 0.4, 0, 0.5, 0.3];
    expect(m.predict(x)).toBe(m.predict(x));
    expect(m.predict(x)).toBeGreaterThanOrEqual(0);
    expect(m.predict(x)).toBeLessThanOrEqual(1);
  });
});
