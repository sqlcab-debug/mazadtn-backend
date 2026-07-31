import { FallbackService } from './fallback.service';
import { FallbackReason } from './activation.constants';

/** G1.3 — Fallback explicable. */
describe('G1.3 FallbackService', () => {
  function make() {
    const ds = { query: jest.fn(async (sql: string) => {
      if (/GROUP BY l\.category_id/i.test(sql)) return [{ category_id: 'c1', lots: 3, bids: 10 }];
      if (/FROM mazadtn\.sales/i.test(sql)) return [{ id: 's1', title: 'Vente', ends_at: 'x' }];
      if (/FROM mazadtn\.lots/i.test(sql)) return [{ id: 'l1', title: 'Lot' }];
      return [];
    }) } as any;
    const reco = { recommendAnonymous: jest.fn(async () => ({ anonymous: true, items: [{ lotId: 'A1', score: 30 }] })) } as any;
    return { svc: new FallbackService(ds, reco), reco };
  }

  it('compute : items anonymes + listes supplémentaires explicables + raison', async () => {
    const { svc, reco } = make();
    const r = await svc.compute(FallbackReason.ANONYMOUS);
    expect(reco.recommendAnonymous).toHaveBeenCalled();
    expect(r.fallback).toBe(true);
    expect(r.reason).toBe(FallbackReason.ANONYMOUS);
    expect(typeof r.explanation).toBe('string');
    expect(r.items.length).toBe(1);
    expect(r.supplementary.popularCategories.length).toBe(1);
    expect(r.supplementary.endingSoonSales.length).toBe(1);
    expect(r.supplementary.recentActiveLots.length).toBe(1);
  });

  it('raison NO_PROFILE : label explicite', async () => {
    const { svc } = make();
    const r = await svc.compute(FallbackReason.NO_PROFILE);
    expect(r.explanation).toMatch(/profil/i);
  });
});
