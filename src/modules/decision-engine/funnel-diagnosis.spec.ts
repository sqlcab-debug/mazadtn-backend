import { diagnoseFunnel } from './funnel-diagnosis';
const base = { readiness: 80, timeToAuctionMs: 86400000, auctionEnded: false, lotViews: 200, uniqueVisitors: 200, favorites: 5, registrations: 20, bidders: 6, bids: 15, attributionConfidence: 'HIGH' as const, trackingReady: true, hasApprovedCreative: true, hasActiveCampaign: false, sampleSize: 235, analyticsFreshness: 'LT_1H' as const };
describe('funnel diagnosis', () => {
  it('insufficient data (small sample)', () => expect(diagnoseFunnel({ ...base, sampleSize: 3, lotViews: 2, registrations: 1, bidders: 0 })).toBe('INSUFFICIENT_DATA'));
  it('traffic gap', () => expect(diagnoseFunnel({ ...base, lotViews: 10, sampleSize: 40 })).toBe('TRAFFIC_GAP'));
  it('registration gap (1000 views, 5 reg)', () => expect(diagnoseFunnel({ ...base, lotViews: 1000, registrations: 5, bidders: 0, sampleSize: 1005 })).toBe('REGISTRATION_GAP'));
  it('bidder gap', () => expect(diagnoseFunnel({ ...base, lotViews: 500, registrations: 50, bidders: 2, sampleSize: 560 })).toBe('BIDDER_GAP'));
  it('healthy', () => expect(diagnoseFunnel(base)).toBe('CONVERSION_HEALTHY'));
});
