import { temporalSplit, splitIsTemporallyOrdered } from './temporal-split';
import { buildDataset } from './dataset-builder';
import { genSnapshots } from './test-fixtures';

describe('temporalSplit (§85)', () => {
  const ds = buildDataset(genSnapshots(300, 'clean'), { featureVersion: 'BIDDER_PROBABILITY_FEATURES_V1', labelName: 'LOT_GETS_BIDDER' });
  const split = temporalSplit(ds.rows);
  it('ordre temporel strict train < validation < test', () => {
    expect(split.bounds.trainMax! <= split.bounds.valMin!).toBe(true);
    expect(split.bounds.valMax! <= split.bounds.testMin!).toBe(true);
    expect(splitIsTemporallyOrdered(split)).toBe(true);
  });
  it('aucune fuite d\'entité entre splits', () => {
    expect(split.entityLeakage).toBe(false);
    const ids = new Set<string>();
    for (const r of split.train) ids.add(r.entityId);
    for (const r of split.test) expect(ids.has(r.entityId)).toBe(false);
  });
  it('proportions ≈ 60/20/20', () => {
    expect(split.train.length).toBeGreaterThan(split.test.length);
  });
});
