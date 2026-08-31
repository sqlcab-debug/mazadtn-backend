/**
 * Phase 2 — Génération centralisée et DÉTERMINISTE des UTM (réutilise Data Foundation
 * Phase 0.5). Aucune PII. Convention stable, valeurs assainies pour URL.
 */
export type UtmChannel = 'facebook' | 'instagram' | 'tiktok' | 'linkedin' | 'seo' | 'email';

const MEDIUM: Record<UtmChannel, string> = {
  facebook: 'paid_social', instagram: 'paid_social', tiktok: 'paid_social',
  linkedin: 'paid_social', seo: 'organic', email: 'email',
};

const slug = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60);

export interface UtmParams {
  utm_source: string; utm_medium: string; utm_campaign: string;
  utm_content?: string; utm_term?: string;
}

/** Construit les UTM d'une campagne/lot/canal/variante. IDs techniques uniquement. */
export function buildUtm(opts: {
  channel: UtmChannel; campaignId: string; lotId?: string; variant?: string; term?: string;
}): UtmParams {
  const p: UtmParams = {
    utm_source: opts.channel,
    utm_medium: MEDIUM[opts.channel] || 'referral',
    utm_campaign: `mazadtn_${slug(opts.campaignId)}`,
  };
  if (opts.lotId) p.utm_content = `lot_${slug(opts.lotId)}${opts.variant ? '_' + slug(opts.variant) : ''}`;
  if (opts.term) p.utm_term = slug(opts.term);
  return p;
}

/** URL de destination MazadTN sûre (pas d'open-redirect, pas de scheme javascript). */
export function buildDestinationUrl(base: string, lotId: string | undefined, utm: UtmParams): string {
  const origin = 'https://www.mazadtn.com';
  const path = lotId ? `/lot/${encodeURIComponent(lotId)}` : '/catalogue';
  const qs = Object.entries(utm).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
  void base;
  return `${origin}${path}?${qs}`;
}
