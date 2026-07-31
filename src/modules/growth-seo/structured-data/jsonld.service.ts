import { Injectable } from '@nestjs/common';
import { SEO_SITE } from '../growth-seo.constants';

export interface JsonLdValidation {
  valid: boolean;
  errors: string[];
}

/**
 * JsonLdService — construit et VALIDE des données structurées Schema.org (JSON-LD).
 * PUR, déterministe. Types : Organization, BreadcrumbList, ItemList, Product, Offer,
 * Event (enchère), FAQPage. SHADOW : le JSON-LD est stocké, jamais injecté publiquement.
 */
@Injectable()
export class JsonLdService {
  organization(): any {
    return {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'MazadTN',
      url: SEO_SITE,
      logo: `${SEO_SITE}/og-image.png`,
      sameAs: [] as string[],
    };
  }

  breadcrumb(items: Array<{ name: string; path: string }>): any {
    return {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: items.map((it, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: it.name,
        item: `${SEO_SITE}${it.path}`,
      })),
    };
  }

  itemList(name: string, lots: Array<{ id: string; slug?: string | null; title?: string | null }>): any {
    return {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name,
      numberOfItems: lots.length,
      itemListElement: lots.map((l, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        url: `${SEO_SITE}/lot/${l.slug || l.id}`,
        name: l.title || undefined,
      })),
    };
  }

  product(lot: { id: string; slug?: string | null; title?: string | null; price?: number | null; image?: string | null }): any {
    const offer: any = {
      '@type': 'Offer',
      url: `${SEO_SITE}/lot/${lot.slug || lot.id}`,
      priceCurrency: 'TND',
      availability: 'https://schema.org/InStock',
    };
    if (lot.price != null) offer.price = Number(lot.price);
    return {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: lot.title || 'Lot',
      image: lot.image || undefined,
      offers: offer,
    };
  }

  /** Enchère : Schema.org n'a pas de type « Auction » → Event daté avec offre. */
  auction(sale: { id: string; title?: string | null; startsAt?: string | null; endsAt?: string | null }): any {
    return {
      '@context': 'https://schema.org',
      '@type': 'Event',
      additionalType: 'https://schema.org/SaleEvent',
      name: sale.title || 'Vente aux enchères',
      startDate: sale.startsAt || undefined,
      endDate: sale.endsAt || undefined,
      eventAttendanceMode: 'https://schema.org/OnlineEventAttendanceMode',
      url: `${SEO_SITE}/vente/${sale.id}`,
    };
  }

  faq(qa: Array<{ q: string; a: string }>): any {
    return {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: qa.map((x) => ({
        '@type': 'Question',
        name: x.q,
        acceptedAnswer: { '@type': 'Answer', text: x.a },
      })),
    };
  }

  /** Validation minimale : @context + @type + sérialisable + non vide. */
  validate(node: any): JsonLdValidation {
    const errors: string[] = [];
    if (!node || typeof node !== 'object') { errors.push('node_not_object'); return { valid: false, errors }; }
    if (node['@context'] !== 'https://schema.org') errors.push('missing_or_bad_context');
    if (!node['@type']) errors.push('missing_type');
    try {
      const s = JSON.stringify(node);
      if (!s || s.length < 10) errors.push('empty');
    } catch {
      errors.push('not_serializable');
    }
    // Contraintes par type
    if (node['@type'] === 'ItemList' && !Array.isArray(node.itemListElement)) errors.push('itemlist_no_elements');
    if (node['@type'] === 'BreadcrumbList' && !Array.isArray(node.itemListElement)) errors.push('breadcrumb_no_elements');
    if (node['@type'] === 'FAQPage' && !Array.isArray(node.mainEntity)) errors.push('faq_no_questions');
    return { valid: errors.length === 0, errors };
  }

  validateAll(nodes: any[]): JsonLdValidation {
    const errors: string[] = [];
    for (const n of nodes) {
      const r = this.validate(n);
      if (!r.valid) errors.push(...r.errors.map((e) => `${n?.['@type'] ?? 'unknown'}:${e}`));
    }
    return { valid: errors.length === 0, errors };
  }
}
