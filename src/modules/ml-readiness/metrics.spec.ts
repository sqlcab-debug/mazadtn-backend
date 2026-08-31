import { rocAuc, prAuc, precisionAtK, brier, precisionRecallF1, pickThreshold, Scored } from './metrics';

describe('metrics (§21/§22/§46)', () => {
  const perfect: Scored[] = [
    { score: 0.9, label: 1 }, { score: 0.8, label: 1 }, { score: 0.2, label: 0 }, { score: 0.1, label: 0 },
  ];
  it('ROC-AUC = 1 pour un classement parfait', () => { expect(rocAuc(perfect)).toBe(1); });
  it('ROC-AUC = null si une seule classe', () => { expect(rocAuc([{ score: 0.5, label: 1 }])).toBeNull(); });
  it('PR-AUC élevée pour un classement parfait', () => { expect(prAuc(perfect)!).toBeGreaterThan(0.9); });
  it('Precision@K', () => { expect(precisionAtK(perfect, 2)).toBe(1); });
  it('Brier bas quand calibré', () => { expect(brier(perfect)!).toBeLessThan(0.05); });
  it('precisionRecallF1 gère la division par zéro', () => {
    const r = precisionRecallF1([{ score: 0.1, label: 0 }], 0.9);
    expect(r.precision).toBeNull();
  });
  it('pickThreshold ne renvoie pas systématiquement 0.5', () => {
    const t = pickThreshold(perfect);
    expect(t).toBeGreaterThanOrEqual(0.05);
    expect(t).toBeLessThanOrEqual(0.95);
  });
});
