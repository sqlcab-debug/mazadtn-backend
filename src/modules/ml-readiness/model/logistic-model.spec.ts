import { LogisticModel } from './logistic-model';

/** Données linéairement séparables déterministes. */
function makeData(n: number) {
  const X: number[][] = []; const y: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i % 10); const b = ((i * 3) % 7);
    X.push([a, b]);
    y.push(a + b > 8 ? 1 : 0);
  }
  return { X, y };
}

describe('LogisticModel (§89 reproductibilité)', () => {
  it('entraînement DÉTERMINISTE (même données → mêmes poids/prédictions)', () => {
    const { X, y } = makeData(200);
    const m1 = new LogisticModel('V1'); m1.train(X, y);
    const m2 = new LogisticModel('V1'); m2.train(X, y);
    expect(m1.predictBatch(X)).toEqual(m2.predictBatch(X));
  });
  it('apprend un signal séparable (AUC train raisonnable)', () => {
    const { X, y } = makeData(300);
    const m = new LogisticModel('V1'); m.train(X, y);
    const preds = m.predictBatch(X);
    // séparation grossière : moyenne des scores positifs > négatifs
    const pos = preds.filter((_, i) => y[i] === 1); const neg = preds.filter((_, i) => y[i] === 0);
    const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
    expect(mean(pos)).toBeGreaterThan(mean(neg));
  });
  it('predict avant train → erreur', () => {
    expect(() => new LogisticModel('V1').predict([1, 2])).toThrow();
  });
  it('metadata expose version + config', () => {
    const m = new LogisticModel('BIDDER_PROBABILITY_FEATURES_V1'); m.train(makeData(50).X, makeData(50).y);
    expect(m.getVersion()).toBe('LOGREG_V1');
    expect(m.getMetadata().featureVersion).toBe('BIDDER_PROBABILITY_FEATURES_V1');
  });
});
