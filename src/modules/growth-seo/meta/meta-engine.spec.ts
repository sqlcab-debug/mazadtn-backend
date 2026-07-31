import { MetaEngineService } from './meta-engine.service';
import { META_LIMITS, SEO_SITE } from '../growth-seo.constants';

/** G1.4 — Meta Engine (title/description/canonical/OG/Twitter/hreflang). */
describe('G1.4 MetaEngineService', () => {
  const svc = new MetaEngineService();
  const ctx = { pageType: 'category', name: 'Véhicules utilitaires', path: '/categorie/vehicules-utilitaires', itemCount: 42 };

  it('title borné à 60 caractères', () => {
    const m = svc.build({ ...ctx, name: 'Une catégorie au nom vraiment très très très long pour dépasser' });
    expect(m.title.length).toBeLessThanOrEqual(META_LIMITS.titleMax);
  });

  it('description dans [descMin..descMax]', () => {
    const m = svc.build(ctx);
    expect(m.description.length).toBeLessThanOrEqual(META_LIMITS.descMax);
    expect(m.description.length).toBeGreaterThanOrEqual(40);
  });

  it('canonical = SITE + path', () => {
    const m = svc.build(ctx);
    expect(m.canonical).toBe(`${SEO_SITE}${ctx.path}`);
  });

  it('hreflang FR/AR/EN + x-default', () => {
    const m = svc.build(ctx);
    expect(m.hreflang.fr).toBe(`${SEO_SITE}${ctx.path}`);
    expect(m.hreflang.ar).toBe(`${SEO_SITE}/ar${ctx.path}`);
    expect(m.hreflang.en).toBe(`${SEO_SITE}/en${ctx.path}`);
    expect(m.hreflang['x-default']).toBe(`${SEO_SITE}${ctx.path}`);
  });

  it('OpenGraph + Twitter cohérents', () => {
    const m = svc.build(ctx);
    expect(m.openGraph['og:title']).toBe(m.title);
    expect(m.openGraph['og:url']).toBe(m.canonical);
    expect(m.twitter['twitter:card']).toBe('summary_large_image');
  });

  it('robots préparé index,follow (non appliqué en shadow)', () => {
    expect(svc.build(ctx).robots).toBe('index,follow');
  });
});
