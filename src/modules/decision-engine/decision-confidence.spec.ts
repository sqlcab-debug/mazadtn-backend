import { computeConfidence } from './decision-confidence';
const base = { readiness: 80, timeToAuctionMs: 86400000, auctionEnded: false, lotViews: 200, uniqueVisitors: 200, favorites: 5, registrations: 20, bidders: 6, bids: 15, attributionConfidence: 'HIGH' as const, trackingReady: true, hasApprovedCreative: true, hasActiveCampaign: false, sampleSize: 235, analyticsFreshness: 'REALTIME' as const };
describe('decision confidence', () => {
  it('all fresh -> HIGH', () => expect(computeConfidence(base).grade).toBe('HIGH'));
  it('no data -> UNKNOWN', () => expect(computeConfidence({ ...base, lotViews: null, registrations: null, sampleSize: 0 }).grade).toBe('UNKNOWN'));
  it('small sample degrades', () => { const r = computeConfidence({ ...base, sampleSize: 3 }); expect(['LOW','MEDIUM']).toContain(r.grade); });
  it('stale data penalized', () => { const fresh = computeConfidence(base).score; const stale = computeConfidence({ ...base, analyticsFreshness: 'STALE' }).score; expect(stale).toBeLessThan(fresh); });
});
