import { validateFeatureSet, isUsableFeature, getFeatureSet } from './feature-registry';

describe('FeatureRegistry (§86)', () => {
  it('rejette une feature inconnue', () => {
    const v = validateFeatureSet(['marketingReadiness', 'nExistePas']);
    expect(v.valid).toBe(false);
    expect(v.unknown).toContain('nExistePas');
  });
  it('rejette une feature FUTURE (fuite)', () => {
    const v = validateFeatureSet(['marketingReadiness', 'finalBid']);
    expect(v.valid).toBe(false);
    expect(v.forbidden.map((f) => f.name)).toContain('finalBid');
  });
  it('rejette une feature PII', () => {
    const v = validateFeatureSet(['sellerEmail']);
    expect(v.valid).toBe(false);
    expect(v.forbidden.find((f) => f.name === 'sellerEmail')?.reason).toBe('PII');
  });
  it('isUsableFeature = false pour PII et FUTURE', () => {
    expect(isUsableFeature('winnerUserId')).toBe(false);
    expect(isUsableFeature('paymentStatus')).toBe(false);
    expect(isUsableFeature('marketingReadiness')).toBe(true);
  });
  it('les FeatureSets versionnés sont valides', () => {
    for (const key of ['PROMOTION_PRIORITY_FEATURES_V1', 'BIDDER_PROBABILITY_FEATURES_V1']) {
      expect(validateFeatureSet(getFeatureSet(key).featureNames).valid).toBe(true);
    }
  });
});
