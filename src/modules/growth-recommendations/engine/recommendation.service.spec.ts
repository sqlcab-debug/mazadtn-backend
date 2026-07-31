import { RecommendationService } from './recommendation.service';
import { HeuristicScorer } from '../scoring/heuristic-scorer.service';
import { DEFAULT_RECO_WEIGHTS } from '../growth-recommendations.constants';

/** G1.2B — RecommendationService (orchestration shadow, gate, reproductibilité). */
describe('G1.2B RecommendationService', () => {
  function make(enabled: boolean) {
    const config = {
      isEnabled: jest.fn(async () => enabled),
      isRecommendationsEnabled: jest.fn(async () => enabled),
    } as any;

    const weights: Record<string, number> = {};
    for (const w of DEFAULT_RECO_WEIGHTS) if (w.key.startsWith('weight.')) weights[w.key] = w.weight;
    const weightsSvc = {
      params: jest.fn(async () => ({
        weights, recencyTauDays: 21, saleFreshnessTauDays: 30, popularityNorm: 50,
        ttlSeconds: 900, candidatesMax: 300, resultsMax: 20,
      })),
      invalidate: jest.fn(),
    } as any;

    const cacheStore = new Map<string, any>();
    const cache = {
      get: jest.fn(async (u: string, s: string) => cacheStore.get(`${u}|${s}`) ?? null),
      set: jest.fn(async (u: string, s: string, p: any) => { cacheStore.set(`${u}|${s}`, { payload: p, computedAt: 'x', fromCache: true }); }),
      invalidate: jest.fn(async () => undefined),
      getStats: () => ({ hits: 0, misses: 0, sets: 0, hitRatio: 0 }),
    } as any;

    const now = 1_760_000_000_000;
    const ds = {
      query: jest.fn(async (sql: string) => {
        if (/growth_interest_scores/i.test(sql)) return [{ dimension: 'category', key: 'c1', score_0_100: 80 }];
        if (/activity_level FROM mazadtn\.growth_interest_profiles/i.test(sql)) return [{ activity_level: 'high' }];
        if (/growth_user_segments/i.test(sql)) return [{ segment_key: 'interest.specialist_auto' }];
        if (/FROM mazadtn\.lots l/i.test(sql)) {
          return [
            { id: 'L1', sale_id: 'S1', category_id: 'c1', seller_id: 's1', location_governorate: 'Tunis', location_city: 'Tunis',
              current_price: 15000, starting_price: 10000, status: 'active', bid_count: 5, view_count: 100,
              created_at: new Date(now - 2 * 86400000).toISOString(), ends_at: new Date(now + 5 * 86400000).toISOString(),
              sale_starts_at: new Date(now - 3 * 86400000).toISOString(), category_name: 'Voitures' },
            { id: 'L2', sale_id: 'S2', category_id: 'other', seller_id: 'other', location_governorate: 'Sfax', location_city: 'Sfax',
              current_price: 500, starting_price: 500, status: 'active', bid_count: 0, view_count: 2,
              created_at: new Date(now - 60 * 86400000).toISOString(), ends_at: new Date(now + 5 * 86400000).toISOString(),
              sale_starts_at: new Date(now - 40 * 86400000).toISOString(), category_name: 'Divers' },
          ];
        }
        return [];
      }),
    } as any;

    const svc = new RecommendationService(ds, config, weightsSvc, cache, new HeuristicScorer());
    return { svc, ds, cache, config };
  }

  it('gate OFF → disabled, aucun calcul', async () => {
    const { svc, ds } = make(false);
    const r = await svc.recommend('U1');
    expect(r.disabled).toBe(true);
    expect(r.items).toHaveLength(0);
    expect(ds.query).not.toHaveBeenCalled();
  });

  it('ON → calcule, classe, explique et met en cache', async () => {
    const { svc, cache } = make(true);
    const r = await svc.recommend('U1');
    expect(r.disabled).toBeUndefined();
    expect(r.items.length).toBeGreaterThan(0);
    // Classé par score décroissant : L1 (intérêt fort) avant L2.
    expect(r.items[0].lotId).toBe('L1');
    expect(r.items[0].score).toBeGreaterThan(r.items[1].score);
    // Explicabilité présente.
    expect(Array.isArray(r.items[0].explanation)).toBe(true);
    expect(r.items[0].explanation.length).toBeGreaterThan(0);
    expect(r.fromCache).toBe(false);
    expect(cache.set).toHaveBeenCalled();
  });

  it('cache hit → retourne le cache sans recalcul', async () => {
    const { svc, ds } = make(true);
    await svc.recommend('U1'); // remplit le cache
    const callsAfterFirst = (ds.query as jest.Mock).mock.calls.length;
    const r2 = await svc.recommend('U1'); // doit lire le cache
    expect(r2.fromCache).toBe(true);
    expect((ds.query as jest.Mock).mock.calls.length).toBe(callsAfterFirst); // aucune requête supplémentaire
  });

  it('replay : reproductible (deux calculs forcés identiques)', async () => {
    const { svc } = make(true);
    const r = await svc.replay('U1');
    expect(r.reproducible).toBe(true);
    expect(r.count).toBeGreaterThan(0);
  });

  it('scope sales → agrège par vente', async () => {
    const { svc } = make(true);
    const r = await svc.recommend('U1', 'sales' as any);
    expect(r.scope).toBe('sales');
    expect(r.items[0].saleId).toBeDefined();
  });
});
