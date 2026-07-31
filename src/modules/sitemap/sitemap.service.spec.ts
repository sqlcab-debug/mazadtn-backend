import { SitemapService } from './sitemap.service';

describe('SitemapService (SEO)', () => {
  it('utilise le domaine www et inclut pages statiques + ventes + lots', async () => {
    const ds = {
      query: jest
        .fn()
        // 1er appel = lots
        .mockResolvedValueOnce([
          { id: 'l1', slug: 'lot-un', updated_at: '2026-07-30T00:00:00Z' },
        ])
        // 2e appel = ventes
        .mockResolvedValueOnce([
          { id: 's1', slug: 'vente-un', updated_at: '2026-07-29T00:00:00Z' },
        ]),
    } as any;
    const svc = new SitemapService(ds);
    const xml = await svc.generate();

    // Domaine canonique www (pas d'apex nu)
    expect(xml).toContain('<loc>https://www.mazadtn.com/</loc>');
    expect(xml).not.toContain('<loc>https://mazadtn.com/');
    // Pages statiques
    expect(xml).toContain('https://www.mazadtn.com/catalogue');
    // Vente + lot par slug
    expect(xml).toContain('https://www.mazadtn.com/vente/vente-un');
    expect(xml).toContain('https://www.mazadtn.com/lot/lot-un');
    // XML valide minimal
    expect(xml).toContain('<urlset');
  });
});
