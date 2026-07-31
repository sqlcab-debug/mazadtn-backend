import { Injectable } from '@nestjs/common';
import { SEO_SITE } from '../growth-seo.constants';

export interface SitemapEntry {
  loc: string;          // chemin absolu OU relatif (préfixé par SEO_SITE si relatif)
  lastmod?: string | null;
  images?: string[];
}

/**
 * SitemapEngineService — construit des sitemaps XML valides (urlset + index). PUR,
 * déterministe. SHADOW : les sitemaps sont stockés (growth_seo_sitemaps), JAMAIS servis
 * publiquement (le sitemap live `modules/sitemap` reste la seule source servie).
 */
@Injectable()
export class SitemapEngineService {
  private esc(s: string): string {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  private abs(loc: string): string {
    return loc.startsWith('http') ? loc : `${SEO_SITE}${loc}`;
  }

  /** Sitemap d'URLs (avec support des images). */
  buildUrlset(entries: SitemapEntry[]): { xml: string; count: number } {
    const body = entries.map((e) => {
      const imgs = (e.images ?? []).map((i) => `<image:image><image:loc>${this.esc(this.abs(i))}</image:loc></image:image>`).join('');
      const lm = e.lastmod ? `<lastmod>${this.esc(e.lastmod)}</lastmod>` : '';
      return `  <url><loc>${this.esc(this.abs(e.loc))}</loc>${lm}${imgs}</url>`;
    }).join('\n');
    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" ` +
      `xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n` +
      body + `\n</urlset>\n`;
    return { xml, count: entries.length };
  }

  /** Sitemap index (référence des sous-sitemaps). */
  buildIndex(children: Array<{ loc: string; lastmod?: string | null }>): { xml: string; count: number } {
    const body = children.map((c) => {
      const lm = c.lastmod ? `<lastmod>${this.esc(c.lastmod)}</lastmod>` : '';
      return `  <sitemap><loc>${this.esc(this.abs(c.loc))}</loc>${lm}</sitemap>`;
    }).join('\n');
    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      body + `\n</sitemapindex>\n`;
    return { xml, count: children.length };
  }
}
