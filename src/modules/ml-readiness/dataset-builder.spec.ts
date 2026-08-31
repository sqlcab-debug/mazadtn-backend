import { buildDataset, computeFingerprint, DatasetLeakageError } from './dataset-builder';
import { genSnapshots } from './test-fixtures';
import { TemporalSnapshotRow } from './ml-readiness.types';

const V = 'BIDDER_PROBABILITY_FEATURES_V1';
const L = 'LOT_GETS_BIDDER';

describe('DatasetBuilder (§87 hash déterministe)', () => {
  it('même snapshots → même fingerprint', () => {
    const a = buildDataset(genSnapshots(120, 'clean'), { featureVersion: V, labelName: L });
    const b = buildDataset(genSnapshots(120, 'clean'), { featureVersion: V, labelName: L });
    expect(a.fingerprint).toBe(b.fingerprint);
    expect(a.rowCount).toBe(b.rowCount);
  });
  it('fingerprint indépendant de l\'ordre d\'insertion', () => {
    const snaps = genSnapshots(60, 'clean');
    const shuffled = [...snaps].reverse();
    expect(buildDataset(snaps, { featureVersion: V, labelName: L }).fingerprint)
      .toBe(buildDataset(shuffled, { featureVersion: V, labelName: L }).fingerprint);
  });
  it('modification → fingerprint différent', () => {
    const a = buildDataset(genSnapshots(120, 'clean'), { featureVersion: V, labelName: L });
    const c = buildDataset(genSnapshots(121, 'clean'), { featureVersion: V, labelName: L });
    expect(a.fingerprint).not.toBe(c.fingerprint);
  });
  it('rejette un dataset avec fuite (§84/§94)', () => {
    const snaps = genSnapshots(20, 'clean');
    (snaps[0].features as any).finalBid = 999; // feature FUTURE
    expect(() => buildDataset(snaps, { featureVersion: V, labelName: L })).toThrow(DatasetLeakageError);
  });
  it('computeFingerprint stable', () => {
    const rows = [{ entityId: 'a', decisionInstantMs: 1, x: [1, 2], y: 1 as const }];
    expect(computeFingerprint(V, L, ['f1', 'f2'], rows)).toBe(computeFingerprint(V, L, ['f1', 'f2'], rows));
  });
});
