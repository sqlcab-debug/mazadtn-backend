import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

const SITE = 'https://www.mazadtn.com';
const DEFAULT_IMG = 'https://www.mazadtn.com/og-image.png';

/**
 * F-XSS-JSONLD (audit sécurité 2026-11-16) — sérialise un objet JSON-LD en
 * échappant les caractères qui permettraient de sortir du contexte `<script>`
 * (`<`, `>`, `&`) ainsi que les séparateurs de ligne U+2028/U+2029. `JSON.stringify`
 * ne les échappe PAS : un champ contrôlé par un vendeur (titre/description de lot)
 * contenant `</script>…` injecterait sinon du script exécutable. Le résultat reste
 * du JSON-LD valide (les séquences `\\u003c` etc. sont interprétées par les parseurs).
 */
export function serializeJsonLd(j: unknown): string {
  return JSON.stringify(j)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

/** Statuts de lot considérés comme publics/indexables. */
const PUBLIC_LOT_STATUSES = [
  'active',
  'upcoming',
  'published',
  'sold',
  'unsold',
];
/** Statuts de vente considérés comme publics/indexables. */
const PUBLIC_SALE_STATUSES = [
  'active',
  'upcoming',
  'published',
  'closed',
  'completed',
  'terminated',
];

export interface PrerenderResult {
  html: string;
  found: boolean; // false => le contrôleur renvoie HTTP 404 + noindex
}

function esc(s: any): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtDate(d: any): string | null {
  if (!d) return null;
  try {
    return new Date(d).toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return null;
  }
}

/**
 * Génère un HTML "prerendu" pour les robots (Google, Bing, Facebook, WhatsApp,
 * LinkedIn…) sur les pages publiques (lot / catalogue / vente). Les vraies
 * balises OG/Twitter/JSON-LD sont injectées côté serveur → aperçus riches au
 * partage + indexation. Les vrais navigateurs reçoivent le SPA normalement
 * (réécriture CloudFront limitée aux bots).
 *
 * IMPORTANT (SEO) :
 * - domaine canonique unifié = www.mazadtn.com (cohérent avec la redirection
 *   apex→www) ;
 * - un lot / une vente inexistant(e) ou non public renvoie found=false →
 *   HTTP 404 + robots noindex (évite les soft-404 indexables).
 */
@Injectable()
export class PrerenderService {
  constructor(private readonly dataSource: DataSource) {}

  // --------------------------------------------------------------- LOT --------
  async lotHtml(key: string): Promise<PrerenderResult> {
    let lot: any = null;
    if (/^[a-zA-Z0-9-]{6,80}$/.test(String(key || ''))) {
      try {
        const rows = await this.dataSource.query(
          `SELECT id, slug, title, description, image_url, current_price, starting_price,
                  location_city, location_governorate, reference, status, ends_at
             FROM mazadtn.lots
            WHERE (id::text = $1 OR slug = $1) AND deleted_at IS NULL LIMIT 1`,
          [key],
        );
        lot = rows[0] || null;
      } catch {
        lot = null;
      }
    }

    // Lot inexistant OU non public → 404 + noindex (pas de soft-404 indexable).
    if (!lot || !PUBLIC_LOT_STATUSES.includes(String(lot.status))) {
      return {
        found: false,
        html: this.wrap({
          title: 'Lot introuvable — MazadTN',
          desc: "Ce lot n'existe pas ou n'est plus disponible sur MazadTN.",
          image: DEFAULT_IMG,
          url: `${SITE}/catalogue`,
          robots: 'noindex,follow',
          body: `<h1>Lot introuvable</h1><p><a href="${SITE}/catalogue">Voir le catalogue des enchères MazadTN</a></p>`,
        }),
      };
    }

    // URL canonique = slug si disponible (consolide UUID → slug)
    const url = `${SITE}/lot/${lot.slug || key}`;
    const title = `${lot.title || 'Lot'} aux enchères | MazadTN`;
    const price = lot.current_price || lot.starting_price;
    const loc = [lot.location_city, lot.location_governorate]
      .filter(Boolean)
      .join(', ');
    const endStr = fmtDate(lot.ends_at);
    const descBase = String(lot.description || '').replace(/\s+/g, ' ').trim();
    const desc = (
      descBase ||
      `Découvrez ${lot.title} aux enchères sur MazadTN${
        price ? `. Mise à prix : ${price} TND` : ''
      }${endStr ? `. Fin des enchères : ${endStr}` : ''}${
        loc ? ` (${loc})` : ''
      }.`
    ).slice(0, 300);
    const image =
      lot.image_url && /^https?:\/\//.test(lot.image_url)
        ? lot.image_url
        : DEFAULT_IMG;

    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: lot.title,
      description: desc,
      image,
      sku: lot.reference || lot.id,
      offers: {
        '@type': 'Offer',
        priceCurrency: 'TND',
        ...(price ? { price: String(price).replace(',', '.') } : {}),
        url,
        availability: 'https://schema.org/InStock',
        ...(lot.ends_at
          ? { priceValidUntil: new Date(lot.ends_at).toISOString().slice(0, 10) }
          : {}),
      },
    };

    const body =
      `<h1>${esc(lot.title)}</h1>` +
      (image !== DEFAULT_IMG
        ? `<img src="${esc(image)}" alt="${esc(lot.title)}" width="600" />`
        : '') +
      `<p>${esc(desc)}</p>` +
      (price ? `<p>Mise à prix : ${esc(price)} TND</p>` : '') +
      (endStr ? `<p>Fin des enchères : ${esc(endStr)}</p>` : '') +
      (loc ? `<p>Localisation : ${esc(loc)}</p>` : '') +
      `<p><a href="${esc(url)}">Voir l'enchère sur MazadTN</a></p>`;

    return {
      found: true,
      html: this.wrap({ title, desc, image, url, jsonLd, body, type: 'product' }),
    };
  }

  // --------------------------------------------------------- CATALOGUE --------
  async catalogueHtml(): Promise<PrerenderResult> {
    let lots: any[] = [];
    try {
      lots = await this.dataSource.query(
        `SELECT id, slug, title, image_url, current_price, starting_price
           FROM mazadtn.lots
          WHERE deleted_at IS NULL AND status IN ('active','upcoming')
          ORDER BY is_featured DESC NULLS LAST, updated_at DESC
          LIMIT 60`,
      );
    } catch {
      lots = [];
    }

    const url = `${SITE}/catalogue`;
    const count = lots.length;
    const title = 'Catalogue des enchères publiques en ligne | MazadTN';
    const desc =
      `Parcourez les lots aux enchères sur MazadTN : véhicules, équipements ` +
      `professionnels, matériels BTP et plus.` +
      (count ? ` ${count} lots actuellement visibles.` : '');

    const itemList = {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      itemListElement: lots.map((l, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        url: `${SITE}/lot/${l.slug || l.id}`,
        name: l.title,
      })),
    };
    const breadcrumb = {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'MazadTN', item: SITE },
        {
          '@type': 'ListItem',
          position: 2,
          name: 'Catalogue',
          item: url,
        },
      ],
    };

    const body =
      `<h1>Catalogue des enchères MazadTN</h1>` +
      `<p>${esc(desc)}</p>` +
      `<ul>` +
      lots
        .map(
          (l) =>
            `<li><a href="${SITE}/lot/${esc(l.slug || l.id)}">${esc(
              l.title,
            )}</a></li>`,
        )
        .join('') +
      `</ul>`;

    return {
      found: true,
      html: this.wrap({
        title,
        desc,
        image: DEFAULT_IMG,
        url,
        jsonLd: [itemList, breadcrumb],
        body,
        type: 'website',
      }),
    };
  }

  // -------------------------------------------------------------- VENTE --------
  async saleHtml(key: string): Promise<PrerenderResult> {
    let sale: any = null;
    if (/^[a-zA-Z0-9-]{6,120}$/.test(String(key || ''))) {
      try {
        const rows = await this.dataSource.query(
          `SELECT id, slug, title, description, status, starts_at, ends_at, seller_name
             FROM mazadtn.sales
            WHERE (id::text = $1 OR slug = $1) AND deleted_at IS NULL LIMIT 1`,
          [key],
        );
        sale = rows[0] || null;
      } catch {
        sale = null;
      }
    }

    if (!sale || !PUBLIC_SALE_STATUSES.includes(String(sale.status))) {
      return {
        found: false,
        html: this.wrap({
          title: 'Vente introuvable — MazadTN',
          desc: "Cette vente n'existe pas ou n'est plus disponible sur MazadTN.",
          image: DEFAULT_IMG,
          url: `${SITE}/catalogue`,
          robots: 'noindex,follow',
          body: `<h1>Vente introuvable</h1><p><a href="${SITE}/catalogue">Voir le catalogue des enchères MazadTN</a></p>`,
        }),
      };
    }

    let lots: any[] = [];
    try {
      lots = await this.dataSource.query(
        `SELECT id, slug, title FROM mazadtn.lots
          WHERE sale_id = $1 AND deleted_at IS NULL
            AND status IN ('active','upcoming','published','sold','unsold')
          ORDER BY lot_number ASC NULLS LAST LIMIT 200`,
        [sale.id],
      );
    } catch {
      lots = [];
    }

    const url = `${SITE}/vente/${sale.slug || key}`;
    const title = `${sale.title} — Vente aux enchères en Tunisie | MazadTN`;
    const endStr = fmtDate(sale.ends_at);
    const descBase = String(sale.description || '').replace(/\s+/g, ' ').trim();
    const desc = (
      descBase ||
      `Vente aux enchères « ${sale.title} » sur MazadTN${
        lots.length ? ` — ${lots.length} lots` : ''
      }${endStr ? `. Clôture : ${endStr}` : ''}.`
    ).slice(0, 300);

    const itemList = {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: sale.title,
      itemListElement: lots.map((l, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        url: `${SITE}/lot/${l.slug || l.id}`,
        name: l.title,
      })),
    };
    const breadcrumb = {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'MazadTN', item: SITE },
        { '@type': 'ListItem', position: 2, name: 'Catalogue', item: `${SITE}/catalogue` },
        { '@type': 'ListItem', position: 3, name: sale.title, item: url },
      ],
    };

    const body =
      `<h1>${esc(sale.title)}</h1>` +
      `<p>${esc(desc)}</p>` +
      (endStr ? `<p>Clôture : ${esc(endStr)}</p>` : '') +
      `<ul>` +
      lots
        .map(
          (l) =>
            `<li><a href="${SITE}/lot/${esc(l.slug || l.id)}">${esc(
              l.title,
            )}</a></li>`,
        )
        .join('') +
      `</ul>`;

    return {
      found: true,
      html: this.wrap({
        title,
        desc,
        image: DEFAULT_IMG,
        url,
        jsonLd: [itemList, breadcrumb],
        body,
        type: 'website',
      }),
    };
  }

  // --------------------------------------------------------------- WRAP -------
  private wrap(o: {
    title: string;
    desc: string;
    image: string;
    url: string;
    jsonLd?: any;
    body: string;
    robots?: string;
    type?: string;
  }): string {
    const robots = o.robots || 'index,follow,max-image-preview:large';
    const ogType = o.type || 'website';
    const jsonLdArr = o.jsonLd
      ? Array.isArray(o.jsonLd)
        ? o.jsonLd
        : [o.jsonLd]
      : [];
    return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(o.title)}</title>
<meta name="description" content="${esc(o.desc)}" />
<link rel="canonical" href="${esc(o.url)}" />
<meta name="robots" content="${esc(robots)}" />
<meta property="og:type" content="${esc(ogType)}" />
<meta property="og:site_name" content="MazadTN" />
<meta property="og:title" content="${esc(o.title)}" />
<meta property="og:description" content="${esc(o.desc)}" />
<meta property="og:url" content="${esc(o.url)}" />
<meta property="og:image" content="${esc(o.image)}" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:locale" content="fr_TN" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(o.title)}" />
<meta name="twitter:description" content="${esc(o.desc)}" />
<meta name="twitter:image" content="${esc(o.image)}" />
${jsonLdArr
      .map(
        // F-XSS-JSONLD : sérialisation JSON-LD échappée → breakout `</script>` impossible.
        (j) =>
          `<script type="application/ld+json">${serializeJsonLd(j)}</script>`,
      )
      .join('\n')}
</head>
<body>
${o.body}
</body>
</html>`;
  }
}
