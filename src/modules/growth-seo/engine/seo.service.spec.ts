import { SeoService } from './seo.service';
import { SeoScorerService } from '../scoring/seo-scorer.service';
import { MetaEngineService } from '../meta/meta-engine.service';
import { JsonLdService } from '../structured-data/jsonld.service';
import { SitemapEngineService } from '../sitemap/sitemap-engine.service';
import { SeoQualityService } from '../quality/seo-quality.service';
import { DEFAULT_SEO_WEIGHTS } from '../growth-seo.constants';

/** G1.4 — SeoService (orchestration shadow : gate, génération, recalcul, replay). */
describe('G1.4 SeoService', () => {
  function make(enabled: boolean) {
    const config = {
      isEnabled: jest.fn(async () => enabled),
      isSeoEngineEnabled: jest.fn(async () => enabled),
    } as any;
    const weightsMap: Record<string, number> = {};
    for (const w of DEFAULT_SEO_WEIGHTS) if (w.key.startsWith('weight.')) weightsMap[w.key] = w.weight;
    const weights = {
      params: jest.fn(async () => ({ weights: weightsMap, popularityNorm: 200, volumeNorm: 50, interestNorm: 100, freshnessTauDays: 30 })),
      invalidate: jest.fn(),
    } as any;

    const iso = new Date(1_760_000_000_000).toISOString();
    const ds = {
      query: jest.fn(async (sql: string) => {
        if (/l\.category_id AS key/i.test(sql)) return [{ key: 'c1', name: 'Voitures', lots: 10, bids: 50, views: 200, fresh: iso }];
        if (/location_governorate AS key/i.test(sql)) return [{ key: 'Tunis', lots: 5, bids: 10, views: 50, fresh: iso }];
        if (/l\.seller_id AS key/i.test(sql)) return [{ key: 's1', lots: 3, bids: 5, views: 20, fresh: iso }];
        if (/s\.sale_type AS key/i.test(sql)) return [{ key: 'standard', lots: 8, bids: 20, views: 100, fresh: iso }];
        if (/location_governorate AS city/i.test(sql)) return [{ cat: 'c1', cat_name: 'Voitures', city: 'Tunis', lots: 4, bids: 8, views: 40, fresh: iso }];
        if (/FROM mazadtn\.legal_reviews/i.test(sql)) return [{ key: 'b1', lots: 2 }];
        // Distribution par (catégorie, bande de budget) : une bande peuplée (≥3) + une mince (<3).
        if (/CASE[\s\S]*WHEN COALESCE\(l\.current_price/i.test(sql)) return [
          { cat: 'c1', band: '0-1k', lots: 6, bids: 12, views: 40, fresh: iso },
          { cat: 'c1', band: '100k+', lots: 1, bids: 0, views: 2, fresh: iso },
        ];
        if (/growth_interest_scores WHERE dimension/i.test(sql)) return [{ key: 'c1', n: 12 }];
        if (/FROM mazadtn\.payments/i.test(sql)) return [{ key: 'c1', n: 3 }];
        if (/INSERT INTO mazadtn\.growth_seo_pages/i.test(sql)) return [{ id: 'p1' }];
        if (/FROM mazadtn\.lots/i.test(sql)) return [{ id: 'l1', slug: 'lot-1', updated_at: iso, image_url: 'https://cdn/x.jpg' }];
        if (/FROM mazadtn\.sales/i.test(sql)) return [{ id: 'sale1', updated_at: iso }];
        if (/FROM mazadtn\.growth_seo_pages WHERE page_type/i.test(sql)) return [{ path: '/categorie/voitures', updated_at: iso }];
        return [];
      }),
    } as any;

    const svc = new SeoService(ds, config, weights, new SeoScorerService(), new MetaEngineService(),
      new JsonLdService(), new SitemapEngineService(), new SeoQualityService(new JsonLdService()));
    return { svc, ds };
  }

  it('gate OFF → disabled, aucun calcul', async () => {
    const { svc, ds } = make(false);
    const r = await svc.recalculate();
    expect(r.disabled).toBe(true);
    expect(ds.query).not.toHaveBeenCalled();
  });

  it('computeAll : génère des drafts pour plusieurs types de pages', async () => {
    const { svc } = make(true);
    const drafts = await (svc as any).computeAll();
    const types = new Set(drafts.map((d: any) => d.pageType));
    expect(drafts.length).toBeGreaterThan(0);
    expect(types.has('category')).toBe(true);
    expect(types.has('city')).toBe(true);
    expect(types.has('category_city')).toBe(true);
    // Levier #1 : seules les bandes budget ≥ minBudgetItems (3) sont générées.
    // Mock : c1|0-1k = 6 lots (générée), c1|100k+ = 1 lot (ignorée).
    const budgetDrafts = drafts.filter((d: any) => d.pageType === 'category_budget');
    expect(budgetDrafts.length).toBe(1);
    expect(budgetDrafts[0].path).toContain('/budget/0-1k');
    expect(budgetDrafts[0].itemCount).toBe(6); // compte RÉEL de la bande, pas le total catégorie (10)
    // Chaque draft a méta + jsonld + score + explication
    const d = drafts[0];
    expect(d.title).toBeTruthy();
    expect(d.canonical).toContain('https://mazadtn.com');
    expect(Array.isArray(d.jsonldJson)).toBe(true);
    expect(d.score).toBeGreaterThanOrEqual(0);
  });

  it('recalculate : persiste les pages + génère les sitemaps', async () => {
    const { svc, ds } = make(true);
    const r = await svc.recalculate();
    expect(r.disabled).toBe(false);
    expect(r.pages).toBeGreaterThan(0);
    expect(r.sitemaps).toBeDefined();
    // Une insertion de sitemap index a eu lieu
    const insertedSitemaps = (ds.query as jest.Mock).mock.calls.filter((c) => /INSERT INTO mazadtn\.growth_seo_sitemaps/i.test(c[0]));
    expect(insertedSitemaps.length).toBeGreaterThan(0);
    // Le prune des pages obsolètes est émis exactement une fois (aligne le cache shadow).
    const pruneCalls = (ds.query as jest.Mock).mock.calls.filter((c) => /DELETE FROM mazadtn\.growth_seo_pages[\s\S]*NOT EXISTS/i.test(c[0]));
    expect(pruneCalls.length).toBe(1);
  });

  it('replay : reproductible (deux calculs identiques)', async () => {
    const { svc } = make(true);
    const r = await svc.replay();
    expect(r.reproducible).toBe(true);
    expect(r.pages).toBeGreaterThan(0);
  });
});
