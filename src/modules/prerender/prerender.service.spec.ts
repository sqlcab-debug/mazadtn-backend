import { PrerenderService } from './prerender.service';

/** DataSource factice : renvoie des lignes programmables selon la requête. */
function makeDs(rows: any[]) {
  return { query: jest.fn().mockResolvedValue(rows) } as any;
}

describe('PrerenderService (SEO)', () => {
  describe('lotHtml', () => {
    it('renvoie found=false + noindex + 404 pour un lot inexistant', async () => {
      const svc = new PrerenderService(makeDs([]));
      const r = await svc.lotHtml('lot-inexistant-xyz');
      expect(r.found).toBe(false);
      expect(r.html).toContain('name="robots" content="noindex,follow"');
    });

    it('renvoie found=false pour un lot non public (ex. draft)', async () => {
      const svc = new PrerenderService(
        makeDs([{ id: 'u1', slug: 'brouillon-abc', title: 'Brouillon', status: 'draft' }]),
      );
      const r = await svc.lotHtml('brouillon-abc');
      expect(r.found).toBe(false);
      expect(r.html).toContain('noindex');
    });

    it('renvoie found=true avec meta par-lot et canonical en www pour un lot public', async () => {
      const svc = new PrerenderService(
        makeDs([
          {
            id: 'u1',
            slug: 'peugeot-expert-2p',
            title: 'Peugeot Expert',
            description: 'Utilitaire 2022',
            image_url: 'https://cdn.example.com/x.webp',
            current_price: '35000',
            status: 'active',
            ends_at: '2026-08-15T10:00:00Z',
          },
        ]),
      );
      const r = await svc.lotHtml('peugeot-expert-2p');
      expect(r.found).toBe(true);
      expect(r.html).toContain('<title>Peugeot Expert aux enchères | MazadTN</title>');
      expect(r.html).toContain(
        'rel="canonical" href="https://www.mazadtn.com/lot/peugeot-expert-2p"',
      );
      expect(r.html).toContain('index,follow');
      expect(r.html).toContain('application/ld+json');
      // pas de domaine apex nu
      expect(r.html).not.toContain('href="https://mazadtn.com/lot/');
    });
  });

  describe('catalogueHtml', () => {
    it('génère un ItemList et un canonical catalogue en www', async () => {
      const svc = new PrerenderService(
        makeDs([
          { id: 'a', slug: 'lot-a', title: 'Lot A' },
          { id: 'b', slug: 'lot-b', title: 'Lot B' },
        ]),
      );
      const r = await svc.catalogueHtml();
      expect(r.found).toBe(true);
      expect(r.html).toContain('rel="canonical" href="https://www.mazadtn.com/catalogue"');
      expect(r.html).toContain('"@type":"ItemList"');
      expect(r.html).toContain('/lot/lot-a');
    });
  });

  describe('saleHtml', () => {
    it('renvoie 404/noindex pour une vente inexistante', async () => {
      const svc = new PrerenderService(makeDs([]));
      const r = await svc.saleHtml('vente-inexistante-xyz');
      expect(r.found).toBe(false);
      expect(r.html).toContain('noindex');
    });

    it('renvoie found=true avec canonical /vente/<slug> en www pour une vente publique', async () => {
      const ds = {
        query: jest
          .fn()
          .mockResolvedValueOnce([
            { id: 's1', slug: 'grande-vente', title: 'Grande Vente', status: 'active' },
          ])
          .mockResolvedValueOnce([{ id: 'l1', slug: 'lot-1', title: 'Lot 1' }]),
      } as any;
      const svc = new PrerenderService(ds);
      const r = await svc.saleHtml('grande-vente');
      expect(r.found).toBe(true);
      expect(r.html).toContain('rel="canonical" href="https://www.mazadtn.com/vente/grande-vente"');
      expect(r.html).toContain('Grande Vente');
    });
  });
});
