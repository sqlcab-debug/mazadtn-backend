import { RecommendationCacheService } from './recommendation-cache.service';

/** G1.2B — Cache de recommandations (TTL, hit/miss, invalidation). */
describe('G1.2B RecommendationCacheService', () => {
  function make(fresh: boolean) {
    const store = new Map<string, any>();
    const ds = {
      query: jest.fn(async (sql: string, params: any[] = []) => {
        if (/SELECT payload, computed_at/i.test(sql)) {
          return fresh ? [{ payload: { items: [1, 2] }, computed_at: '2026-07-09T00:00:00Z' }] : [];
        }
        if (/INSERT INTO mazadtn\.growth_recommendation_cache/i.test(sql)) { store.set('set', params); return []; }
        if (/DELETE FROM mazadtn\.growth_recommendation_cache/i.test(sql)) { store.set('del', params); return []; }
        return [];
      }),
    } as any;
    return { svc: new RecommendationCacheService(ds), ds, store };
  }

  it('get : hit si entrée fraîche + incrémente hits', async () => {
    const { svc } = make(true);
    const r = await svc.get('U1', 'lots');
    expect(r).not.toBeNull();
    expect(r!.fromCache).toBe(true);
    expect(svc.getStats().hits).toBe(1);
    expect(svc.getStats().hitRatio).toBe(1);
  });

  it('get : miss si aucune entrée fraîche', async () => {
    const { svc } = make(false);
    const r = await svc.get('U1', 'lots');
    expect(r).toBeNull();
    expect(svc.getStats().misses).toBe(1);
  });

  it('set : upsert avec TTL', async () => {
    const { svc, store } = make(false);
    await svc.set('U1', 'lots', { items: [] }, 900);
    expect(store.get('set')).toBeDefined();
    expect(svc.getStats().sets).toBe(1);
  });

  it('invalidate : supprime les entrées de l’utilisateur', async () => {
    const { svc, store } = make(true);
    await svc.invalidate('U1');
    expect(store.get('del')[0]).toBe('U1');
  });

  it('hitRatio = hits / (hits + misses)', async () => {
    const { svc } = make(true);
    await svc.get('U1', 'lots'); // hit
    const m = make(false);
    // simuler un miss sur la même instance
    (svc as any).stats.misses = 1;
    expect(svc.getStats().hitRatio).toBe(0.5);
  });
});
