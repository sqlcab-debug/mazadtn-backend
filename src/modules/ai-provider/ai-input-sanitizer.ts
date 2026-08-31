/**
 * Phase 1 — Assainisseur d'entrées IA. Barrière PII CENTRALE et testable.
 *
 * Règles : allowlist de champs, bornage des tailles, suppression HTML, masquage PII
 * évidente (email/téléphone/IP/RIB/…). Traite les textes vendeur (titre/description)
 * comme des DONNÉES, jamais comme des instructions (défense prompt-injection : le texte
 * n'est jamais concaténé dans un rôle système ; le mock ne l'exécute pas).
 */

const MAX = { title: 300, description: 4000, short: 160, angle: 80 };

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const PHONE_RE = /(?:\+?\d[\s.-]?){8,}/g; // séquences ≥8 chiffres
const IP_RE = /\b\d{1,3}(?:\.\d{1,3}){3}\b/g;
const IBAN_RE = /\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/gi;
const URL_RE = /\bhttps?:\/\/\S+/gi;

/** Retire le HTML et masque la PII évidente d'un texte libre (borné). */
export function scrubText(input: unknown, max = MAX.description): string {
  let s = String(input ?? '');
  s = s.replace(/<[^>]*>/g, ' '); // supprime les balises HTML
  s = s.replace(EMAIL_RE, '[email masqué]');
  s = s.replace(IBAN_RE, '[iban masqué]');
  s = s.replace(PHONE_RE, (m) => (m.replace(/\D/g, '').length >= 8 ? '[tel masqué]' : m));
  s = s.replace(IP_RE, '[ip masquée]');
  s = s.replace(URL_RE, '[lien retiré]');
  s = s.replace(/\s+/g, ' ').trim();
  return s.slice(0, max);
}

/** Détecte s'il reste de la PII évidente (pour tests/garde). */
export function containsObviousPii(s: string): boolean {
  return (
    EMAIL_RE.test(s) ||
    IBAN_RE.test(s) ||
    IP_RE.test(s) ||
    /(?:\+?\d[\s.-]?){8,}/.test(s)
  );
}

export interface RawLotForContext {
  title?: string | null;
  description?: string | null;
  category?: string | null;
  subcategory?: string | null;
  brand?: string | null;
  model?: string | null;
  year?: number | null;
  condition?: string | null;
  locationCity?: string | null;
  locationGovernorate?: string | null;
  startingPrice?: number | null;
  reservePrice?: number | null;
  currency?: string | null;
  auctionStart?: string | null;
  auctionEnd?: string | null;
  imageCount?: number | null;
  sellerType?: string | null;
  viewCount?: number | null;
  favoriteCount?: number | null;
  bidCount?: number | null;
  uniqueBidders?: number | null;
}

const num = (v: any): number | null =>
  v == null || v === '' || isNaN(Number(v)) ? null : Number(v);
const int0 = (v: any): number => (isNaN(Number(v)) ? 0 : Math.max(0, Math.floor(Number(v))));

/**
 * Construit un SafeLotMarketingContext : ALLOWLIST stricte + scrub + bornage.
 * Aucune PII possible en sortie (les champs nominatifs ne sont jamais copiés).
 */
export function buildSafeLotContext(raw: RawLotForContext) {
  const title = scrubText(raw.title, MAX.title);
  return {
    hasTitle: title.length > 0,
    title,
    description: scrubText(raw.description, MAX.description),
    category: raw.category ? scrubText(raw.category, MAX.short) : null,
    subcategory: raw.subcategory ? scrubText(raw.subcategory, MAX.short) : null,
    brand: raw.brand ? scrubText(raw.brand, MAX.short) : null,
    model: raw.model ? scrubText(raw.model, MAX.short) : null,
    year: num(raw.year),
    condition: raw.condition ? scrubText(raw.condition, MAX.short) : null,
    locationGeneral:
      raw.locationGovernorate || raw.locationCity
        ? scrubText(raw.locationGovernorate || raw.locationCity, MAX.short)
        : null,
    startingPrice: num(raw.startingPrice),
    reservePrice: num(raw.reservePrice),
    currency: (raw.currency || 'TND').slice(0, 8),
    auctionStart: raw.auctionStart ? String(raw.auctionStart).slice(0, 40) : null,
    auctionEnd: raw.auctionEnd ? String(raw.auctionEnd).slice(0, 40) : null,
    imageCount: int0(raw.imageCount),
    sellerType: raw.sellerType ? scrubText(raw.sellerType, 40) : null,
    viewCount: int0(raw.viewCount),
    favoriteCount: int0(raw.favoriteCount),
    bidCount: int0(raw.bidCount),
    uniqueBidders: int0(raw.uniqueBidders),
  };
}
