import { buildSnapshot, computeLabel, phaseCode, RawSnapshotInputs } from './temporal-snapshot';

const T = 1_700_000_000_000;
const DAY = 86400000;
const raw = (over: Partial<RawSnapshotInputs> = {}): RawSnapshotInputs => ({
  entityId: 'lot-1', decisionInstantMs: T, auctionStartMs: T + DAY, auctionEndMs: T + 3 * DAY,
  category: 'BTP', sellerType: 'pro', marketingReadiness: 70, lotViewsAsOf: 100, favoritesAsOf: 5,
  registrationsAsOf: 10, biddersAsOf: 2, bidsAsOf: 4, campaignExists: false, trackingQuality: 0.5,
  categoryPriorBidderRate: 0.3, outcomeDistinctBidders: 2, outcomeSold: true, ...over,
});

describe('temporal-snapshot (§8/§9/§34)', () => {
  it('label calculé depuis l\'issue future (jamais en feature)', () => {
    expect(computeLabel('LOT_GETS_BIDDER', raw({ outcomeDistinctBidders: 0 }))).toBe(0);
    expect(computeLabel('LOT_GETS_BIDDER', raw({ outcomeDistinctBidders: 3 }))).toBe(1);
    expect(computeLabel('LOT_GETS_MULTIPLE_BIDDERS', raw({ outcomeDistinctBidders: 1 }))).toBe(0);
    expect(computeLabel('HIGH_PRIORITY_MARKETING_NEED', raw({ outcomeDistinctBidders: 0 }))).toBe(1);
  });
  it('le snapshot ne contient AUCUNE feature future/PII', () => {
    const s = buildSnapshot(raw(), 'LOT_GETS_BIDDER');
    expect(Object.keys(s.features)).not.toContain('finalBid');
    expect(Object.keys(s.features)).not.toContain('winnerUserId');
    expect((s.features as any).outcomeDistinctBidders).toBeUndefined();
  });
  it('toutes les features sont estampillées AS-OF T', () => {
    const s = buildSnapshot(raw(), 'LOT_GETS_BIDDER');
    for (const k of Object.keys(s.features)) expect(s.featureAsOfMs![k]).toBe(T);
  });
  it('phaseCode déterministe', () => {
    expect(phaseCode(null, true)).toBe(0);
    expect(phaseCode(3 * 3600000, false)).toBe(4);
    expect(phaseCode(30 * 3600000, false)).toBe(3);
    expect(phaseCode(10 * DAY, false)).toBe(1);
  });
});
