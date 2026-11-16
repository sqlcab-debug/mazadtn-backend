/**
 * Constructeur DÉTERMINISTE du script marketing ARABE (MSA, ton tunisien) à partir des
 * données d'un lot / d'une vente MazadTN. Aucune dépendance externe, aucun coût, testable offline.
 *
 * Principes (§4, §5, §6, §7 du brief) :
 *  - Le contenu est construit EXPLICITEMENT en arabe côté MazadTN (on ne laisse jamais
 *    Creatify déduire la langue depuis une page potentiellement FR/EN).
 *  - Les marques, modèles, références et caractéristiques techniques restent en l'état
 *    (JCB TLT35, Mercedes-Benz, V200MD, IPC…) — jamais traduits.
 *  - Les chiffres restent tels quels.
 */

export interface MarketingContext {
  title?: string | null;
  category?: string | null;
  brand?: string | null;
  model?: string | null;
  year?: string | number | null;
  reference?: string | null;
  specs?: (string | null | undefined)[] | null;
  startingPrice?: number | string | null;
  currency?: string | null;
  location?: string | null;
  saleDate?: string | Date | null;
}

function clean(v: unknown): string {
  return String(v ?? '').replace(/\s+/g, ' ').trim();
}

function currencyLabelAr(currency?: string | null): string {
  const c = clean(currency).toUpperCase();
  if (!c || c === 'TND' || c === 'DT') return 'دينار تونسي';
  return c; // devise inconnue : garder le code tel quel (pas d'invention de traduction)
}

function formatDateAr(date?: string | Date | null): string {
  if (!date) return '';
  const d = date instanceof Date ? date : new Date(date);
  if (isNaN(d.getTime())) return '';
  // Date grégorienne en chiffres (locale AR, fuseau Tunis) — pas de traduction risquée de mois.
  try {
    return new Intl.DateTimeFormat('ar-TN-u-nu-latn', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: 'Africa/Tunis',
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

function formatPrice(price?: number | string | null): string {
  if (price === null || price === undefined || price === '') return '';
  const n = typeof price === 'number' ? price : parseFloat(String(price).replace(/[^\d.]/g, ''));
  if (!Number.isFinite(n)) return '';
  // Séparateur de milliers, chiffres latins (lisibles), pas de décimales inutiles.
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(n));
}

/** CTA arabes autorisés (rotation déterministe possible ; on en concatène deux courts). */
export const ARABIC_CTAS = [
  'سجّل الآن وشارك في المزاد',
  'اكتشف المزاد على مزاد تونس',
  'قدّم عرضك الآن',
  'لا تفوّت الفرصة',
];

/**
 * Construit le script arabe. Retourne un texte multi-lignes prêt pour `override_script`.
 */
export function buildArabicScript(ctx: MarketingContext): string {
  const lines: string[] = [];
  const title = clean(ctx.title);

  // Accroche
  if (title) {
    lines.push(`مزاد تونس يقدّم لكم: ${title}.`);
  } else {
    lines.push('مزاد تونس يقدّم لكم فرصة استثنائية في هذا المزاد.');
  }

  // Marque / modèle / année (valeurs latines préservées)
  const idParts = [clean(ctx.brand), clean(ctx.model), ctx.year ? clean(ctx.year) : '']
    .filter(Boolean)
    .join(' ');
  if (idParts) {
    lines.push(`المعروض: ${idParts}.`);
  }

  // Catégorie
  const category = clean(ctx.category);
  if (category) {
    lines.push(`الصنف: ${category}.`);
  }

  // Référence (préservée)
  const reference = clean(ctx.reference);
  if (reference) {
    lines.push(`المرجع: ${reference}.`);
  }

  // Caractéristiques techniques (préservées telles quelles)
  const specs = (ctx.specs || []).map((s) => clean(s)).filter(Boolean);
  if (specs.length > 0) {
    lines.push(`أبرز المواصفات: ${specs.slice(0, 5).join('، ')}.`);
  }

  // Prix de départ
  const price = formatPrice(ctx.startingPrice);
  if (price) {
    lines.push(`ينطلق المزاد من ${price} ${currencyLabelAr(ctx.currency)}.`);
  }

  // Localisation + date de vente
  const location = clean(ctx.location);
  const saleDate = formatDateAr(ctx.saleDate);
  if (location && saleDate) {
    lines.push(`الموقع: ${location} — تاريخ البيع: ${saleDate}.`);
  } else if (location) {
    lines.push(`الموقع: ${location}.`);
  } else if (saleDate) {
    lines.push(`تاريخ البيع: ${saleDate}.`);
  }

  // CTA
  lines.push(`${ARABIC_CTAS[0]} على مزاد تونس. ${ARABIC_CTAS[3]}!`);

  return lines.join('\n');
}
