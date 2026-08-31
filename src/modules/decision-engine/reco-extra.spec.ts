import { recommendChannels } from './channel-recommendation';
import { recommendBudget } from './budget-recommendation';
import { shouldOpenAlert, shouldResolveAlert, dedupKey } from './alert-logic';
const base: any = { readiness: 80, lotViews: 40, sampleSize: 60, category: 'Engins BTP', sellerType: 'pro' };
describe('channel recommendation', () => {
  it('pro -> linkedin en tete', () => { const r = recommendChannels(base); expect(r[0].channel).toBe('linkedin'); expect(r[0].confidence).toBe('MEDIUM'); });
  it('grand public -> pas linkedin en tete', () => { const r = recommendChannels({ ...base, sellerType: 'particulier', category: 'mobilier' }); expect(r[0].channel).not.toBe('linkedin'); });
});
describe('budget recommendation', () => {
  it('confidence UNKNOWN -> N/A (null)', () => { const r = recommendBudget(base, 'UNKNOWN'); expect(r.recommendedBudgetTnd).toBeNull(); });
  it('sample suffisant -> budget borne', () => { const r = recommendBudget(base, 'MEDIUM'); expect(r.recommendedBudgetTnd).toBeGreaterThan(0); expect(r.recommendedBudgetTnd).toBeLessThanOrEqual(50000); });
});
describe('alert logic (repetition + hysteresis + dedup)', () => {
  const now = 1000000000000;
  it('1 occurrence -> pas d alerte', () => expect(shouldOpenAlert([now], now)).toBe(false));
  it('3 occurrences dans la fenetre -> alerte', () => expect(shouldOpenAlert([now-1000, now-2000, now-3000], now)).toBe(true));
  it('resolve si condition disparue', () => expect(shouldResolveAlert(now - 25*3600000, now)).toBe(true));
  it('dedup key stable', () => expect(dedupKey('lot1', 'LOW_TRAFFIC')).toBe('LOW_TRAFFIC:lot1'));
});
