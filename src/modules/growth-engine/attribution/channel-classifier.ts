/**
 * Phase 0.5 — Classification DÉTERMINISTE du canal d'acquisition.
 *
 * Fonction PURE et testable, SANS LLM, SANS I/O. Règles documentées et ordonnées.
 * Retourne l'une des classes : DIRECT / ORGANIC / PAID / EMAIL / SOCIAL / REFERRAL / UNKNOWN.
 */

export type ChannelClass =
  | 'DIRECT'
  | 'ORGANIC'
  | 'PAID'
  | 'EMAIL'
  | 'SOCIAL'
  | 'REFERRAL'
  | 'UNKNOWN';

export interface TouchInput {
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
  referrer?: string | null;
  gclid?: string | null;
  fbclid?: string | null;
}

const norm = (s?: string | null): string =>
  String(s ?? '')
    .trim()
    .toLowerCase();

/** Domaines de moteurs de recherche → ORGANIC quand aucun UTM payant. */
const SEARCH_ENGINES = [
  'google.',
  'bing.',
  'yahoo.',
  'duckduckgo.',
  'ecosia.',
  'qwant.',
  'yandex.',
  'baidu.',
];

/** Réseaux sociaux connus (source OU domaine referrer) → SOCIAL. */
const SOCIAL_SOURCES = [
  'facebook',
  'fb',
  'instagram',
  'ig',
  'tiktok',
  'linkedin',
  'twitter',
  'x.com',
  'youtube',
  'whatsapp',
  'snapchat',
  'pinterest',
  'reddit',
  'telegram',
];

/** Médiums considérés comme payants. */
const PAID_MEDIUMS = [
  'cpc',
  'ppc',
  'paid',
  'paidsearch',
  'paid_search',
  'paid_social',
  'paidsocial',
  'display',
  'cpm',
  'cpv',
  'banner',
  'ads',
  'ad',
  'retargeting',
];

/** Extrait le hostname d'un referrer, tolérant aux URLs malformées. */
export function referrerHost(referrer?: string | null): string {
  const r = norm(referrer);
  if (!r) return '';
  try {
    return new URL(r.includes('://') ? r : `https://${r}`).hostname.toLowerCase();
  } catch {
    return r.replace(/^https?:\/\//, '').split('/')[0] || '';
  }
}

/**
 * Ordre de priorité des règles (documenté) :
 *  1. gclid/fbclid présents OU utm_medium payant                → PAID
 *  2. utm_medium = email (ou source newsletter)                 → EMAIL
 *  3. utm_source/medium social OU referrer social               → SOCIAL
 *  4. utm_medium organic OU referrer = moteur de recherche      → ORGANIC
 *  5. utm_source/medium présent mais non classé                 → REFERRAL (piste connue)
 *  6. referrer externe présent, sans UTM                        → REFERRAL
 *  7. aucun UTM ET aucun referrer                               → DIRECT
 *  8. sinon                                                     → UNKNOWN
 */
export function classifyChannel(t: TouchInput): ChannelClass {
  const source = norm(t.utm_source);
  const medium = norm(t.utm_medium);
  const host = referrerHost(t.referrer);
  const hasUtm = !!(source || medium || norm(t.utm_campaign));
  const hasClickId = !!(norm(t.gclid) || norm(t.fbclid));

  // 1) PAID
  if (hasClickId || PAID_MEDIUMS.includes(medium)) return 'PAID';

  // 2) EMAIL
  if (medium === 'email' || medium === 'e-mail' || medium === 'newsletter')
    return 'EMAIL';
  if (source === 'newsletter' || source === 'brevo' || source === 'sendinblue')
    return 'EMAIL';

  // 3) SOCIAL
  const isSocialSource = SOCIAL_SOURCES.some((s) => source.includes(s));
  const isSocialMedium = medium === 'social' || medium.includes('social');
  const isSocialReferrer = SOCIAL_SOURCES.some((s) => host.includes(s));
  if (isSocialSource || isSocialMedium || isSocialReferrer) return 'SOCIAL';

  // 4) ORGANIC
  const isSearchReferrer = SEARCH_ENGINES.some((s) => host.includes(s));
  if (medium === 'organic' || isSearchReferrer) return 'ORGANIC';

  // 5) UTM présent mais non classé → piste connue = REFERRAL
  if (hasUtm) return 'REFERRAL';

  // 6) Referrer externe présent, sans UTM → REFERRAL
  if (host) return 'REFERRAL';

  // 7) Aucun UTM ET aucun referrer → DIRECT (affirmation déterministe)
  if (!hasUtm && !host) return 'DIRECT';

  // 8) Fallback
  return 'UNKNOWN';
}
