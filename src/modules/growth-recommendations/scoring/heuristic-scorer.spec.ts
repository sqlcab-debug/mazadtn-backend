import { HeuristicScorer } from './heuristic-scorer.service';
import { DEFAULT_RECO_WEIGHTS, ScoreComponent } from '../growth-recommendations.constants';
import { LotCandidate, ScorerParams, UserContext } from './recommendation-scorer.interface';

/** G1.2B — Scorer heuristique (pur, explicable, reproductible). */
describe('G1.2B HeuristicScorer', () => {
  const scorer = new HeuristicScorer();
  const NOW = 1_760_000_000_000;

  const params = (): ScorerParams => {
    const weights: Record<string, number> = {};
    for (const w of DEFAULT_RECO_WEIGHTS) if (w.key.startsWith('weight.')) weights[w.key] = w.weight;
    return { weights, recencyTauDays: 21, saleFreshnessTauDays: 30, popularityNorm: 50, nowMs: NOW };
  };

  const ctx = (): UserContext => ({
    userId: 'U1',
    categoryScores: { c1: 80 }, sellerScores: { s1: 60 }, regionScores: { Tunis: 50 }, priceScores: { '5k-20k': 70 },
    activityLevel: 'high', segments: ['interest.specialist_auto'],
  });

  const lot = (over: Partial<LotCandidate> = {}): LotCandidate => ({
    lotId: 'L1', saleId: 'S1', categoryId: 'c1', categoryName: 'Voitures et véhicules', sellerId: 's1',
    region: 'Tunis', city: 'Tunis', price: 15000, status: 'active', bidCount: 5, viewCount: 100,
    lotCreatedAtMs: NOW - 2 * 86_400_000, saleStartsAtMs: NOW - 3 * 86_400_000, endsAtMs: NOW + 5 * 86_400_000,
    ...over,
  });

  it('score borné 0→100', () => {
    const r = scorer.score(lot(), ctx(), params());
    expect(r.score).toBeGreaterThan(0);
    expect(r.score).toBeLessThanOrEqual(100);
  });

  it('explication : catégorie préférée ~24 pts (30 × 0.8)', () => {
    const r = scorer.score(lot(), ctx(), params());
    const cat = r.explanation.find((e) => e.component === ScoreComponent.CATEGORY);
    expect(cat).toBeDefined();
    expect(cat!.points).toBe(24);
  });

  it('explication : segment spécialiste auto = 12 pts', () => {
    const r = scorer.score(lot(), ctx(), params());
    const seg = r.explanation.find((e) => e.component === ScoreComponent.SEGMENT);
    expect(seg!.points).toBe(12);
  });

  it('somme des points d’explication = score', () => {
    const r = scorer.score(lot(), ctx(), params());
    const sum = r.explanation.reduce((s, e) => s + e.points, 0);
    expect(Math.min(100, sum)).toBe(r.score);
  });

  it('reproductible : mêmes entrées → même score et même explication', () => {
    const a = scorer.score(lot(), ctx(), params());
    const b = scorer.score(lot(), ctx(), params());
    expect(a.score).toBe(b.score);
    expect(JSON.stringify(a.explanation)).toBe(JSON.stringify(b.explanation));
  });

  it('lot sans intérêt : score plus faible mais non nul (popularité/dispo)', () => {
    const cold: UserContext = { userId: 'U2', categoryScores: {}, sellerScores: {}, regionScores: {}, priceScores: {}, activityLevel: 'dormant', segments: [] };
    const r = scorer.score(lot({ categoryId: 'other', sellerId: 'other', region: 'other' }), cold, params());
    const hot = scorer.score(lot(), ctx(), params());
    expect(r.score).toBeLessThan(hot.score);
    expect(r.score).toBeGreaterThan(0); // popularité + disponibilité + activité
  });

  it('lot clôturé : disponibilité = 0 pt', () => {
    const r = scorer.score(lot({ status: 'closed', endsAtMs: NOW - 1000 }), ctx(), params());
    const avail = r.explanation.find((e) => e.component === ScoreComponent.AVAILABILITY);
    expect(avail).toBeUndefined(); // 0 pt → non listé
  });
});
