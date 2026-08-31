import { validateDatasetLeakage, checkSnapshotLeakage } from './leakage-guard';
import { TemporalSnapshotRow } from './ml-readiness.types';

const T = 1_700_000_000_000;
const ok = (): TemporalSnapshotRow => ({
  entityId: 'lot-1', decisionInstantMs: T, auctionStartMs: T + 86400000, auctionEndMs: T + 3 * 86400000,
  features: { marketingReadiness: 80, lotViews: 50 }, featureAsOfMs: { marketingReadiness: T, lotViews: T },
  label: 1, labelName: 'LOT_GETS_BIDDER',
});

describe('LeakageGuard (§84)', () => {
  it('dataset propre passe', () => {
    expect(validateDatasetLeakage([ok()]).passed).toBe(true);
  });
  it('feature FUTURE volontaire → FAIL', () => {
    const r = ok(); (r.features as any).finalBid = 999;
    const issues = checkSnapshotLeakage(r);
    expect(issues.some((i) => i.code === 'FUTURE_FEATURE')).toBe(true);
    expect(validateDatasetLeakage([r]).passed).toBe(false);
  });
  it('feature datée APRÈS T → TEMPORAL_LEAKAGE', () => {
    const r = ok(); r.featureAsOfMs!.lotViews = T + 10;
    expect(checkSnapshotLeakage(r).some((i) => i.code === 'TEMPORAL_LEAKAGE')).toBe(true);
  });
  it('label non futur (clôture ≤ T) → LABEL_NOT_FUTURE', () => {
    const r = ok(); r.auctionEndMs = T - 1;
    expect(checkSnapshotLeakage(r).some((i) => i.code === 'LABEL_NOT_FUTURE')).toBe(true);
  });
  it('feature PII → PII_FEATURE', () => {
    const r = ok(); (r.features as any).sellerEmail = 1;
    expect(checkSnapshotLeakage(r).some((i) => i.code === 'PII_FEATURE')).toBe(true);
  });
});
