import { computePerformance } from './performance';
const internal = { sessions: 100, lotViews: 40, registrations: 10, favorites: 5, bidders: 4, bids: 12, wins: 1, payments: 1, commissionTnd: 300 };
describe('performance (N/A vs 0)', () => {
  it('dry-run : provider metrics = N/A (jamais 0)', () => {
    const p = computePerformance(internal, false);
    expect(p.impressions).toBe('N/A'); expect(p.clicks).toBe('N/A'); expect(p.spendTnd).toBe('N/A'); expect(p.roas).toBe('N/A');
  });
  it('métriques internes = nombres réels', () => {
    const p = computePerformance(internal, false);
    expect(p.sessions).toBe(100); expect(p.bidders).toBe(4);
    expect(p.visitToRegistration).toBe(0.1); // 10/100
  });
  it('ratio N/A si dénominateur 0', () => {
    const p = computePerformance({ ...internal, sessions: 0 }, false);
    expect(p.visitToRegistration).toBe('N/A');
  });
  it('0 interne réel reste 0 (pas N/A)', () => {
    const p = computePerformance({ ...internal, registrations: 0 }, false);
    expect(p.registrations).toBe(0);
  });
});
