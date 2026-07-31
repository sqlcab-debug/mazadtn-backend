import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

const SITE = 'https://www.mazadtn.com';

/**
 * Génère le sitemap XML dynamiquement depuis la base : pages statiques publiques
 * + toutes les pages de lots publiquement significatives (`/lot/<id>`). Caché en
 * mémoire (10 min) pour ne pas régénérer à chaque hit de crawler.
 */
@Injectable()
export class SitemapService {
  private cache: { xml: string; at: number } | null = null;
  private readonly TTL = 10 * 60 * 1000; // 10 minutes

  constructor(private readonly dataSource: DataSource) {}

  private staticPages() {
    return [
      { loc: '/', changefreq: 'daily', priority: '1.0' },
      { loc: '/catalogue', changefreq: 'hourly', priority: '0.9' },
      { loc: '/sellers', changefreq: 'weekly', priority: '0.7' },
      { loc: '/how-it-works', changefreq: 'monthly', priority: '0.6' },
      { loc: '/devenir-vendeur', changefreq: 'monthly', priority: '0.6' },
      { loc: '/support', changefreq: 'monthly', priority: '0.5' },
    ];
  }

  async generate(): Promise<string> {
    const now = Date.now();
    if (this.cache && now - this.cache.at < this.TTL) return this.cache.xml;

    let lots: Array<{ id: string; slug: string; updated_at: any }> = [];
    try {
      lots = await this.dataSource.query(`
        SELECT id, slug, updated_at
        FROM mazadtn.lots
        WHERE deleted_at IS NULL
          AND status IN ('active','upcoming','published','sold','unsold')
        ORDER BY updated_at DESC
        LIMIT 20000
      `);
    } catch {
      lots = [];
    }

    let sales: Array<{ id: string; slug: string; updated_at: any }> = [];
    try {
      sales = await this.dataSource.query(`
        SELECT id, slug, updated_at
        FROM mazadtn.sales
        WHERE deleted_at IS NULL
          AND status IN ('active','upcoming','published','closed','completed','terminated')
        ORDER BY updated_at DESC
        LIMIT 20000
      `);
    } catch {
      sales = [];
    }

    const today = new Date().toISOString().slice(0, 10);
    const urls: string[] = [];

    for (const p of this.staticPages()) {
      urls.push(
        `  <url><loc>${SITE}${p.loc}</loc><lastmod>${today}</lastmod>` +
          `<changefreq>${p.changefreq}</changefreq><priority>${p.priority}</priority></url>`,
      );
    }
    for (const s of sales) {
      if (!s.slug && !s.id) continue;
      const lastmod = s.updated_at
        ? new Date(s.updated_at).toISOString().slice(0, 10)
        : today;
      urls.push(
        `  <url><loc>${SITE}/vente/${s.slug || s.id}</loc><lastmod>${lastmod}</lastmod>` +
          `<changefreq>daily</changefreq><priority>0.7</priority></url>`,
      );
    }
    for (const l of lots) {
      const lastmod = l.updated_at
        ? new Date(l.updated_at).toISOString().slice(0, 10)
        : today;
      urls.push(
        `  <url><loc>${SITE}/lot/${l.slug || l.id}</loc><lastmod>${lastmod}</lastmod>` +
          `<changefreq>hourly</changefreq><priority>0.8</priority></url>`,
      );
    }

    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      urls.join('\n') +
      `\n</urlset>\n`;

    this.cache = { xml, at: now };
    return xml;
  }
}
