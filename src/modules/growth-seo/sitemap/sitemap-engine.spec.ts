import { SitemapEngineService } from './sitemap-engine.service';
import { SEO_SITE } from '../growth-seo.constants';

/** G1.4 — Sitemap Engine (XML valide, index, échappement, images). */
describe('G1.4 SitemapEngineService', () => {
  const svc = new SitemapEngineService();

  it('urlset : XML bien formé, loc absolus, count correct', () => {
    const r = svc.buildUrlset([{ loc: '/lot/abc', lastmod: '2026-07-09' }, { loc: '/lot/def' }]);
    expect(r.count).toBe(2);
    expect(r.xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(r.xml).toContain('<urlset');
    expect(r.xml).toContain(`<loc>${SEO_SITE}/lot/abc</loc>`);
    expect(r.xml).toContain('<lastmod>2026-07-09</lastmod>');
  });

  it('échappe les caractères spéciaux', () => {
    const r = svc.buildUrlset([{ loc: '/search?q=a&b' }]);
    expect(r.xml).toContain('&amp;');
    expect(r.xml).not.toMatch(/q=a&b/);
  });

  it('support des images', () => {
    const r = svc.buildUrlset([{ loc: '/lot/abc', images: ['https://cdn/x.jpg'] }]);
    expect(r.xml).toContain('image:image');
    expect(r.xml).toContain('<image:loc>https://cdn/x.jpg</image:loc>');
  });

  it('index : référence les sous-sitemaps', () => {
    const r = svc.buildIndex([{ loc: '/sitemap-lots.xml' }, { loc: '/sitemap-sales.xml' }]);
    expect(r.count).toBe(2);
    expect(r.xml).toContain('<sitemapindex');
    expect(r.xml).toContain(`<loc>${SEO_SITE}/sitemap-lots.xml</loc>`);
  });

  it('loc absolu conservé si déjà http', () => {
    const r = svc.buildUrlset([{ loc: 'https://autre.tn/x' }]);
    expect(r.xml).toContain('<loc>https://autre.tn/x</loc>');
  });
});
