import { PlacementFallbackService } from './placement-fallback.service';
import { FallbackStrategy } from '../growth-placements.constants';

/** G2.1 — Fallback (catalogue / populaire / récent / fin proche / reco anonyme). */
describe('G2.1 PlacementFallbackService', () => {
  function make(rows: any[], recoItems: any[] = []) {
    const ds = { query: jest.fn(async () => rows) } as any;
    const reco = { recommendAnonymous: jest.fn(async () => ({ items: recoItems })) } as any;
    return { svc: new PlacementFallbackService(ds, reco), reco };
  }

  it('reco_anonymous → items via Recommendation Core', async () => {
    const { svc, reco } = make([], [{ lotId: 'L1', score: 70 }]);
    const r = await svc.resolve(FallbackStrategy.RECO_ANONYMOUS, 5);
    expect(reco.recommendAnonymous).toHaveBeenCalled();
    expect(r.source).toBe('reco_anonymous');
    expect(r.items[0].itemType).toBe('lot');
    expect(r.items[0].id).toBe('L1');
  });

  it('popular_sales → ventes (itemType sale)', async () => {
    const { svc } = make([{ id: 'S1', title: 'Vente', bids: 10 }]);
    const r = await svc.resolve(FallbackStrategy.POPULAR_SALES, 5);
    expect(r.source).toBe('popular_sales');
    expect(r.items[0].itemType).toBe('sale');
  });

  it('catalog → lots actifs', async () => {
    const { svc } = make([{ id: 'L1', title: 'Lot' }]);
    const r = await svc.resolve(FallbackStrategy.CATALOG, 5);
    expect(r.source).toBe('catalog');
    expect(r.items[0].itemType).toBe('lot');
  });

  it('stratégie inconnue → aucun item', async () => {
    const { svc } = make([{ id: 'x' }]);
    const r = await svc.resolve('nope', 5);
    expect(r.items).toHaveLength(0);
    expect(r.source).toBe('none');
  });

  it('ne lève jamais si la requête échoue', async () => {
    const ds = { query: jest.fn(async () => { throw new Error('db'); }) } as any;
    const svc = new PlacementFallbackService(ds, { recommendAnonymous: jest.fn(async () => ({ items: [] })) } as any);
    const r = await svc.resolve(FallbackStrategy.CATALOG, 5);
    expect(r.items).toHaveLength(0);
  });
});
