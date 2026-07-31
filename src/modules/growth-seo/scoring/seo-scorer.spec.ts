import { SeoScorerService, SeoFacts } from './seo-scorer.service';
import { DEFAULT_SEO_WEIGHTS } from '../growth-seo.constants';

/** G1.4 — SEO Scorer (pur, explicable, reproductible). */
describe('G1.4 SeoScorerService', () => {
  const scorer = new SeoScorerService();
  const NOW = 1_760_000_000_000;
  const params = () => {
    const weights: Record<string, number> = {};
    for (const w of DEFAULT_SEO_WEIGHTS) if (w.key.startsWith('weight.')) weights[w.key] = w.weight;
    return { weights, popularityNorm: 200, volumeNorm: 50, interestNorm: 100, freshnessTauDays: 30 };
  };
  const facts = (o: Partial<SeoFacts> = {}): SeoFacts => ({
    bidCount: 100, viewCount: 500, lotCount: 30, interestUsers: 40,
    freshestLotMs: NOW - 3 * 86400000, hasPayments: true, completeness: 1, nowMs: NOW, ...o,
  });

  it('score borné 0→100', () => {
    const r = scorer.score(facts(), params());
    expect(r.score).toBeGreaterThan(0);
    expect(r.score).toBeLessThanOrEqual(100);
  });

  it('explication : somme des points = score', () => {
    const r = scorer.score(facts(), params());
    const sum = r.explanation.reduce((s, e) => s + e.points, 0);
    expect(Math.min(100, sum)).toBe(r.score);
  });

  it('reproductible : mêmes faits → même score et explication', () => {
    const a = scorer.score(facts(), params());
    const b = scorer.score(facts(), params());
    expect(a.score).toBe(b.score);
    expect(JSON.stringify(a.explanation)).toBe(JSON.stringify(b.explanation));
  });

  it('entité vide/froide → score plus faible', () => {
    const hot = scorer.score(facts(), params());
    const cold = scorer.score(facts({ bidCount: 0, viewCount: 0, lotCount: 1, interestUsers: 0, hasPayments: false, completeness: 0.5 }), params());
    expect(cold.score).toBeLessThan(hot.score);
  });

  it('complétude contribue au score', () => {
    const withC = scorer.score(facts({ completeness: 1 }), params());
    const noC = scorer.score(facts({ completeness: 0 }), params());
    expect(withC.score).toBeGreaterThan(noC.score);
  });
});
