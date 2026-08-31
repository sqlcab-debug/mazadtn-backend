import { assessUseCases } from './use-case-assessment';

describe('assessUseCases (§16-19, §104-105)', () => {
  const cases = assessUseCases({
    datasetStatus: 'PARTIALLY_READY', sampleAdequate: false, hasBidderLabel: true, hasSoldLabel: true,
    hasProviderMetrics: false, hasRealCampaignSpendHistory: false, financialDataComplete: false,
  });
  const by = (k: string) => cases.find((c) => c.key === k)!;

  it('5 cas d\'usage évalués', () => { expect(cases.length).toBe(5); });
  it('BUDGET_OPTIMIZATION → NOT_READY (DRY-RUN, pas de spend réel)', () => {
    expect(by('BUDGET_OPTIMIZATION').dataReadiness).toBe('NOT_READY');
  });
  it('CHANNEL_OPTIMIZATION → NOT_READY (pas de métriques provider)', () => {
    expect(by('CHANNEL_OPTIMIZATION').dataReadiness).toBe('NOT_READY');
  });
  it('aucun cas recommandé en activation immédiate', () => {
    expect(cases.every((c) => c.recommendedNow === false)).toBe(true);
  });
  it('PROMOTION_PRIORITY explicable (HIGH)', () => {
    expect(by('PROMOTION_PRIORITY').explainability).toBe('HIGH');
  });
});
