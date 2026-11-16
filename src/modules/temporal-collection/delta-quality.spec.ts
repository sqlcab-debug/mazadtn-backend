import { computeDelta } from './delta';
import { assessQuality } from './data-quality';
import { TemporalSnapshot } from './temporal.types';

const H = 3600000;
const base = 1_700_000_000_000;
const snap = (hour: number, over: Partial<TemporalSnapshot> = {}): TemporalSnapshot => ({
  lotId: 'lot-1', saleId: null, capturedAt: base + hour * H, auctionStartAt: null, auctionEndAt: null,
  auctionPhase: 'ACCELERATION', hoursToAuctionEnd: null, checkpointLabel: null,
  lotViews: 10, uniqueVisitors: 10, favorites: 1, registrations: 2, bidders: 1, bids: 3,
  marketingReadiness: 50, trackingQuality: null, attributionQuality: null, campaignExists: false, campaignStatus: null,
  quality: 'COMPLETE', qualityReasons: [], captureTrigger: 'PERIODIC', bucket: hour, snapshotVersion: 1, sourceVersion: 'v', ...over,
});

describe('delta (§59)', () => {
  it('10→25 vues → delta 15', () => {
    const d = computeDelta(snap(10, { lotViews: 10 }), snap(11, { lotViews: 25 }));
    expect(d.deltas.lotViews).toBe(15);
    expect(d.regressions).toHaveLength(0);
  });
});

describe('counter regression (§17/§60)', () => {
  it('100→90 vues → régression, delta NON silencieux (null)', () => {
    const d = computeDelta(snap(10, { lotViews: 100 }), snap(11, { lotViews: 90 }));
    expect(d.regressions).toContain('lotViews');
    expect(d.deltas.lotViews).toBeNull(); // jamais -10 utilisé comme feature normale
  });
  it('assessQuality → INCONSISTENT', () => {
    const q = assessQuality(snap(11, { lotViews: 90 }), snap(10, { lotViews: 100 }), base + 11 * H);
    expect(q.quality).toBe('INCONSISTENT');
    expect(q.reasons.some((r) => r.startsWith('COUNTER_REGRESSION'))).toBe(true);
  });
  it('favorites peut baisser sans anomalie (point-in-time)', () => {
    const d = computeDelta(snap(10, { favorites: 5 }), snap(11, { favorites: 3 }));
    expect(d.regressions).not.toContain('favorites');
    expect(d.deltas.favorites).toBe(-2);
  });
});

describe('quality flags (§18)', () => {
  it('champ clé manquant → PARTIAL', () => {
    const q = assessQuality(snap(11, { bidders: null }), snap(10), base + 11 * H);
    expect(q.quality).toBe('PARTIAL');
  });
  it('snapshot ancien → STALE', () => {
    const q = assessQuality(snap(0), null, base + 1000 * H);
    expect(q.quality).toBe('STALE');
  });
  it('complet et frais → COMPLETE', () => {
    expect(assessQuality(snap(11), snap(10), base + 11 * H).quality).toBe('COMPLETE');
  });
});
