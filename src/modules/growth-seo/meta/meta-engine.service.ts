import { Injectable } from '@nestjs/common';
import { META_LIMITS, SEO_LOCALES, SEO_SITE, SeoLocale } from '../growth-seo.constants';

export interface MetaContext {
  pageType: string;
  name: string;
  path: string;         // ex: /categorie/vehicules
  itemCount: number;
  locale?: SeoLocale;
  image?: string;
}

export interface SeoMeta {
  title: string;
  description: string;
  canonical: string;
  robots: string;
  openGraph: Record<string, string>;
  twitter: Record<string, string>;
  hreflang: Record<string, string>;
}

/**
 * MetaEngineService — génère les balises méta (title/description/canonical/OG/Twitter/robots/
 * hreflang FR-AR-EN). PUR, déterministe. SHADOW : rien n'est injecté dans le HTML public.
 */
@Injectable()
export class MetaEngineService {
  private clamp(s: string, max: number): string {
    const t = String(s || '').trim();
    return t.length <= max ? t : t.slice(0, max - 1).trimEnd() + '…';
  }

  private titleFor(ctx: MetaContext): string {
    const base = `${ctx.name} — enchères judiciaires | MazadTN`;
    return this.clamp(base, META_LIMITS.titleMax);
  }

  private descFor(ctx: MetaContext): string {
    const n = ctx.itemCount || 0;
    const lead = n > 0
      ? `${n} lot${n > 1 ? 's' : ''} en enchère pour ${ctx.name} sur MazadTN.`
      : `Enchères judiciaires ${ctx.name} sur MazadTN.`;
    const tail = ' Enchérissez en ligne sur des biens saisis, véhicules, immobilier et matériel en Tunisie.';
    let d = (lead + tail).trim();
    if (d.length < META_LIMITS.descMin) d = d + ' Nouveaux lots régulièrement.';
    return this.clamp(d, META_LIMITS.descMax);
  }

  /** URLs alternées par locale (hreflang). FR = racine, AR/EN = préfixe de langue. */
  private hreflang(path: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const l of SEO_LOCALES) {
      out[l] = l === 'fr' ? `${SEO_SITE}${path}` : `${SEO_SITE}/${l}${path}`;
    }
    out['x-default'] = `${SEO_SITE}${path}`;
    return out;
  }

  build(ctx: MetaContext): SeoMeta {
    const canonical = `${SEO_SITE}${ctx.path}`;
    const title = this.titleFor(ctx);
    const description = this.descFor(ctx);
    const image = ctx.image || `${SEO_SITE}/og-image.png`;
    return {
      title,
      description,
      canonical,
      robots: 'index,follow', // valeur PRÉPARÉE (non appliquée en shadow)
      openGraph: {
        'og:title': title,
        'og:description': description,
        'og:type': 'website',
        'og:url': canonical,
        'og:site_name': 'MazadTN',
        'og:image': image,
        'og:locale': (ctx.locale || 'fr') === 'ar' ? 'ar_TN' : (ctx.locale || 'fr') === 'en' ? 'en_US' : 'fr_FR',
      },
      twitter: {
        'twitter:card': 'summary_large_image',
        'twitter:title': title,
        'twitter:description': description,
        'twitter:image': image,
      },
      hreflang: this.hreflang(ctx.path),
    };
  }
}
