import { computeAttributionConfidence } from './attribution-confidence';

const base = {
  hasVisitorId: false,
  hasSessionId: false,
  hasUtm: false,
  hasReferrer: false,
  hasIdentityLink: false,
  touchAgeHours: null as number | null,
  coherentWithConversion: false,
};

describe('computeAttributionConfidence (déterministe)', () => {
  it('UNKNOWN quand aucun identifiant ni signal', () => {
    const r = computeAttributionConfidence({ ...base });
    expect(r.grade).toBe('UNKNOWN');
    expect(r.score).toBe(0);
    expect(r.isAttributable).toBe(false);
  });

  it('HIGH quand tous les signaux forts sont présents', () => {
    const r = computeAttributionConfidence({
      hasVisitorId: true,
      hasSessionId: true,
      hasUtm: true,
      hasReferrer: true,
      hasIdentityLink: true,
      touchAgeHours: 2,
      coherentWithConversion: true,
    });
    expect(r.grade).toBe('HIGH');
    expect(r.score).toBeGreaterThanOrEqual(70);
    expect(r.isAttributable).toBe(true);
  });

  it('MEDIUM pour un ensemble partiel', () => {
    const r = computeAttributionConfidence({
      ...base,
      hasVisitorId: true,
      hasUtm: true,
    }); // 20 + 25 = 45
    expect(r.grade).toBe('MEDIUM');
  });

  it('LOW pour un seul signal faible', () => {
    const r = computeAttributionConfidence({
      ...base,
      hasReferrer: true,
    }); // 10
    expect(r.grade).toBe('LOW');
    expect(r.isAttributable).toBe(true);
  });

  it('pénalise un touch ancien (>30j)', () => {
    const recent = computeAttributionConfidence({
      ...base,
      hasVisitorId: true,
      hasUtm: true,
      touchAgeHours: 1,
    });
    const old = computeAttributionConfidence({
      ...base,
      hasVisitorId: true,
      hasUtm: true,
      touchAgeHours: 24 * 40,
    });
    expect(old.score).toBeLessThan(recent.score);
  });

  it('score borné 0..100', () => {
    const r = computeAttributionConfidence({
      hasVisitorId: true,
      hasSessionId: true,
      hasUtm: true,
      hasReferrer: true,
      hasIdentityLink: true,
      touchAgeHours: 1,
      coherentWithConversion: true,
    });
    expect(r.score).toBeLessThanOrEqual(100);
    expect(r.score).toBeGreaterThanOrEqual(0);
    expect(r.reasons.length).toBeGreaterThan(0);
  });
});
