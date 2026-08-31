import { stableFingerprint } from './decision-fingerprint';
const base: any = { readiness: 80, timeToAuctionMs: 1000, auctionEnded: false, lotViews: 100, uniqueVisitors: 100, favorites: 3, registrations: 10, bidders: 4, bids: 12, attributionConfidence: 'HIGH', trackingReady: true, hasApprovedCreative: true, hasActiveCampaign: false, sampleSize: 122, analyticsFreshness: 'LT_1H', category: 'BTP', sellerType: 'pro' };
describe('stableFingerprint', () => {
  it('meme contenu -> meme empreinte', () => { expect(stableFingerprint(base)).toBe(stableFingerprint({ ...base })); });
  it('ignore le delta temps volatil (timeToAuctionMs)', () => { expect(stableFingerprint(base)).toBe(stableFingerprint({ ...base, timeToAuctionMs: 999999 })); });
  it('signal modifie -> empreinte differente', () => { expect(stableFingerprint(base)).not.toBe(stableFingerprint({ ...base, lotViews: 200 })); });
});
