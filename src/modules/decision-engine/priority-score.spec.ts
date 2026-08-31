import { computePriority } from './priority-score';
const base = { readiness: 80, timeToAuctionMs: 86400000, auctionEnded: false, lotViews: 200, uniqueVisitors: 200, favorites: 5, registrations: 20, bidders: 6, bids: 15, attributionConfidence: 'HIGH' as const, trackingReady: true, hasApprovedCreative: true, hasActiveCampaign: false, sampleSize: 235, analyticsFreshness: 'LT_1H' as const };
describe('priority score', () => {
  it('deterministe + borne 0-100', () => { const a = computePriority(base).score; const b = computePriority(base).score; expect(a).toBe(b); expect(a).toBeGreaterThanOrEqual(0); expect(a).toBeLessThanOrEqual(100); });
  it('ended -> 0', () => expect(computePriority({ ...base, auctionEnded: true }).score).toBe(0));
  it('low traffic + close -> priority plus haute que healthy', () => {
    const low = computePriority({ ...base, lotViews: 5, timeToAuctionMs: 3*3600000 }).score;
    const healthy = computePriority({ ...base, lotViews: 400, hasActiveCampaign: true }).score;
    expect(low).toBeGreaterThan(healthy);
  });
});
