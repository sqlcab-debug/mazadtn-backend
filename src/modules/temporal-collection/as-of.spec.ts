import { pickAsOf } from './as-of';
import { TemporalSnapshot } from './temporal.types';

const H = 3600000;
const base = 1_700_000_000_000;
const snap = (hour: number, views: number): TemporalSnapshot => ({
  lotId: 'lot-1', saleId: null, capturedAt: base + hour * H, auctionStartAt: null, auctionEndAt: null,
  auctionPhase: 'ACCELERATION', hoursToAuctionEnd: null, checkpointLabel: null,
  lotViews: views, uniqueVisitors: views, favorites: 0, registrations: 0, bidders: 0, bids: 0,
  marketingReadiness: null, trackingQuality: null, attributionQuality: null, campaignExists: false, campaignStatus: null,
  quality: 'COMPLETE', qualityReasons: [], captureTrigger: 'PERIODIC', bucket: hour, snapshotVersion: 1, sourceVersion: 'v',
});

describe('AS-OF (§57)', () => {
  const snaps = [snap(10, 10), snap(11, 20), snap(12, 35)];
  it('AS-OF 11:30 → 20 (jamais 35)', () => {
    const r = pickAsOf(snaps, base + 11.5 * H);
    expect(r?.lotViews).toBe(20);
  });
  it('AS-OF 10:00 exact → 10', () => { expect(pickAsOf(snaps, base + 10 * H)?.lotViews).toBe(10); });
  it('AS-OF avant tout snapshot → null', () => { expect(pickAsOf(snaps, base + 9 * H)).toBeNull(); });
  it('AS-OF après le dernier → 35', () => { expect(pickAsOf(snaps, base + 20 * H)?.lotViews).toBe(35); });
});
