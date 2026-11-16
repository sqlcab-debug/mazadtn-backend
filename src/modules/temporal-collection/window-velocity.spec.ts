import { windowMetric, velocity } from './window-metrics';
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

describe('window metrics (§14) — dérivés honnêtes', () => {
  const snaps = [snap(0, 100), snap(24, 260)]; // +160 vues en 24h
  it('viewsLast24h = cumulatif(now) − AS-OF(now−24h)', () => {
    const w = windowMetric(snaps, 'lotViews', 24 * H, base + 24 * H);
    expect(w.value).toBe(160);
  });
  it('fenêtre non couverte (aucun snapshot ≤ now−window) → null (jamais un chiffre inventé)', () => {
    const w = windowMetric([snap(23, 250), snap(24, 260)], 'lotViews', 24 * H, base + 24 * H);
    expect(w.value).toBeNull();
    expect(w.reason).toBe('WINDOW_NOT_COVERED');
  });
  it('vélocité déterministe = delta/heures', () => {
    const v = velocity(snaps, 'lotViews', 24 * H, base + 24 * H);
    expect(v.perHour).toBeCloseTo(160 / 24, 3);
  });
});
