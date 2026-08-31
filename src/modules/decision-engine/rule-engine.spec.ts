import { evaluate } from './rule-engine';
import { DecisionInputs } from './decision.types';
const base: DecisionInputs = { readiness: 85, timeToAuctionMs: 2*86400000, auctionEnded: false, lotViews: 500, uniqueVisitors: 500, favorites: 10, registrations: 40, bidders: 12, bids: 30, attributionConfidence: 'HIGH', trackingReady: true, hasApprovedCreative: true, hasActiveCampaign: false, sampleSize: 570, analyticsFreshness: 'LT_1H', category: 'Engins BTP', sellerType: 'pro' };
describe('rule engine', () => {
  it('healthy -> NO_ACTION', () => { const r = evaluate(base); expect(r.recommendations[0].type).toBe('NO_ACTION'); });
  it('low readiness -> IMPROVE_LOT_CONTENT', () => { const r = evaluate({ ...base, readiness: 25 }); expect(r.recommendations.some(x => x.type === 'IMPROVE_LOT_CONTENT')).toBe(true); });
  it('traffic gap + ready -> CREATE_CAMPAIGN (pas de campagne)', () => { const r = evaluate({ ...base, lotViews: 8, sampleSize: 60, registrations: 1, bidders: 0 }); expect(r.recommendations.some(x => x.type === 'CREATE_CAMPAIGN' || x.type === 'INCREASE_TRAFFIC')).toBe(true); });
  it('traffic gap + campagne active -> INCREASE_TRAFFIC', () => { const r = evaluate({ ...base, lotViews: 8, sampleSize: 60, registrations: 1, bidders: 0, hasActiveCampaign: true }); expect(r.recommendations.some(x => x.type === 'INCREASE_TRAFFIC')).toBe(true); });
  it('registration gap -> pas seulement du trafic', () => { const r = evaluate({ ...base, lotViews: 1000, registrations: 5, bidders: 0, sampleSize: 1005 }); expect(r.recommendations.some(x => x.reasonCode === 'REGISTRATION_GAP')).toBe(true); });
  it('bidder gap -> SEND_REMINDER', () => { const r = evaluate({ ...base, lotViews: 500, registrations: 60, bidders: 2, sampleSize: 560 }); expect(r.recommendations.some(x => x.type === 'SEND_REMINDER')).toBe(true); });
  it('ended -> NO_ACTION seul', () => { const r = evaluate({ ...base, auctionEnded: true }); expect(r.recommendations.length).toBe(1); expect(r.recommendations[0].reasonCode).toBe('AUCTION_ENDED'); expect(r.priorityScore).toBe(0); });
  it('low sample -> WAIT_FOR_MORE_DATA seul', () => { const r = evaluate({ ...base, lotViews: 2, registrations: 1, bidders: 0, sampleSize: 3 }); expect(r.recommendations[0].type).toBe('WAIT_FOR_MORE_DATA'); });
  it('max 3 recommandations', () => { const r = evaluate({ ...base, readiness: 25, trackingReady: false, lotViews: 5, sampleSize: 40 }); expect(r.recommendations.length).toBeLessThanOrEqual(3); });
  it('expectedImpact jamais inventé', () => { const r = evaluate({ ...base, lotViews: 8, sampleSize: 60 }); expect(r.recommendations.every(x => x.expectedImpact === 'UNKNOWN')).toBe(true); });
  it('rule versioning present', () => { const r = evaluate(base); expect(r.recommendations[0].ruleId).toBeTruthy(); expect(r.engineVersion).toBe('RULES_V1'); });
});
