import { classifyCheckpoint, auctionPhaseAt, hoursToEnd } from './checkpoint-mapping';
import { bucketFor, idempotencyKey } from './snapshot-bucket';
import { shouldCaptureAfterEvent, DirtyRegistry } from './debounce';
import { checkSnapshotPrivacy } from './privacy-guard';
import { assessBackfill, backfillSummary } from './backfill-audit';
import { computeCoverage } from './coverage-status';

const H = 3600000, DAY = 86400000;
const base = 1_700_000_000_000;

describe('checkpoint mapping (§7)', () => {
  it('J-7/J-3/J-1/H-3 rattachés dans tolérance', () => {
    const end = base + 100 * DAY;
    expect(classifyCheckpoint(end - 7 * DAY, end)).toBe('J-7');
    expect(classifyCheckpoint(end - 3 * DAY, end)).toBe('J-3');
    expect(classifyCheckpoint(end - 1 * DAY, end)).toBe('J-1');
    expect(classifyCheckpoint(end - 3 * H, end)).toBe('H-3');
  });
  it('hors tolérance → null', () => {
    const end = base + 100 * DAY;
    expect(classifyCheckpoint(end - 15 * DAY, end)).toBeNull();
  });
  it('après la fin → null (pas un checkpoint pré-enchère)', () => {
    const end = base + 10 * DAY;
    expect(classifyCheckpoint(end + H, end)).toBeNull();
  });
  it('phase déterministe', () => {
    expect(auctionPhaseAt(base, base + 10 * DAY, base + 12 * DAY, false)).toBe('DISCOVERY');
    expect(auctionPhaseAt(base, null, null, true)).toBe('ENDED');
    expect(hoursToEnd(base, base + 3 * H)).toBeCloseTo(3, 5);
  });
});

describe('idempotency bucket (§11/§61)', () => {
  it('même instant/bucket → même clé', () => {
    const t = base + 12345;
    expect(bucketFor(t)).toBe(bucketFor(t));
    expect(idempotencyKey('lot-1', bucketFor(t), 1)).toBe(idempotencyKey('lot-1', bucketFor(t), 1));
  });
  it('buckets différents pour instants éloignés', () => {
    expect(bucketFor(base)).not.toBe(bucketFor(base + 3 * H));
  });
});

describe('debounce (§10/§81)', () => {
  it('burst dans la fenêtre → une seule capture', () => {
    expect(shouldCaptureAfterEvent(null, 5 * 60000, base)).toBe(true);       // 1ère
    expect(shouldCaptureAfterEvent(base, 5 * 60000, base + 60000)).toBe(false); // 1 min après → non
    expect(shouldCaptureAfterEvent(base, 5 * 60000, base + 6 * 60000)).toBe(true); // 6 min après → oui
  });
  it('DirtyRegistry : 100 events → au plus 1 due', () => {
    const reg = new DirtyRegistry();
    for (let i = 0; i < 100; i++) reg.markDirty('lot-1', base + i);
    expect(reg.size()).toBe(1);
    expect(reg.dueForCapture(base + 100).length).toBe(1);
    reg.markCaptured('lot-1', base + 100);
    expect(reg.dueForCapture(base + 200).length).toBe(0); // debounce
  });
});

describe('privacy (§21)', () => {
  it('champ hors whitelist / PII → rejet', () => {
    expect(checkSnapshotPrivacy({ lotId: 'x', email: 'a@b.c' } as any).ok).toBe(false);
    expect(checkSnapshotPrivacy({ lotId: 'x', visitorId: 'v' } as any).violations.some((v) => v.includes('visitor'))).toBe(true);
  });
  it('snapshot propre → ok', () => {
    expect(checkSnapshotPrivacy({ lotId: 'x', lotViews: 3, bidders: 1, bucket: 1 }).ok).toBe(true);
  });
});

describe('backfill audit (§32/§34 — jamais de synthétique)', () => {
  it('lotViews cumulé → NOT_RECONSTRUCTIBLE', () => {
    const a = assessBackfill({ bids: true, registrations: false, views: false, favorites: true });
    expect(a.find((x) => x.field === 'lotViews')!.reconstructibility).toBe('NOT_RECONSTRUCTIBLE');
    expect(a.find((x) => x.field === 'bids')!.reconstructibility).toBe('RECONSTRUCTIBLE');
    expect(backfillSummary(a).anyReconstructible).toBe(true);
  });
});

describe('collection status (§37/§45)', () => {
  it('0 snapshot → NOT_STARTED', () => {
    expect(computeCoverage({ snapshotCount: 0, lotsCovered: 0, eligibleLots: 10, firstSnapshotAt: null, latestSnapshotAt: null, nowMs: base, checkpoints: [], qualityIssues: 0 }).status).toBe('NOT_STARTED');
  });
  it('peu de snapshots → jamais SUFFICIENT (le scheduler tourne ≠ suffisant)', () => {
    const c = computeCoverage({ snapshotCount: 20, lotsCovered: 5, eligibleLots: 10, firstSnapshotAt: base, latestSnapshotAt: base + 2 * DAY, nowMs: base + 2 * DAY, checkpoints: [], qualityIssues: 0 });
    expect(c.status).not.toBe('SUFFICIENT_FOR_EVALUATION');
  });
});
