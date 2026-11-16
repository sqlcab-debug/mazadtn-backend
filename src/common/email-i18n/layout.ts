/**
 * PHASE 7 — Boîte à outils de rendu des e-mails multilingues (FR / AR / EN).
 *
 * Utilisée pour les variantes AR/EN (additives). Le rendu FR des templates
 * existants reste INCHANGÉ (non-régression §10) : ce module ne le remplace pas.
 *
 * Règles transverses :
 *  - montants / références / IBAN / codes / URLs → toujours LTR isolé, chiffres
 *    latins, identiques quelle que soit la langue (les valeurs ne dépendent
 *    jamais de la langue d'affichage §6) ;
 *  - `dir="rtl"` pour l'arabe, `dir="ltr"` pour fr/en ;
 *  - aucune dépendance aux calculs métier : le module ne fait que de la
 *    présentation.
 */
import { EmailLocale, isRtl } from './locale';
import { MAZADTN_LEGAL } from '../buyer-avis.template';

/** Sous-titre d'en-tête MazadTN par langue. */
const HEADER_SUBTITLE: Record<EmailLocale, string> = {
  fr: 'Enchères en ligne — Tunisie',
  ar: 'مزادات عبر الإنترنت — تونس',
  en: 'Online auctions — Tunisia',
};

/** Échappement HTML minimal (texte dynamique inséré dans le markup). */
export function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Isole un fragment en LTR (montants, codes, IBAN, références, URLs). Empêche
 * tout « retournement » de chiffres/lettres latines en contexte RTL.
 */
export function ltr(content: string): string {
  return `<span dir="ltr" style="unicode-bidi:isolate;">${content}</span>`;
}

/**
 * Formate un montant de façon identique dans toutes les langues : chiffres
 * LATINS, 3 décimales, séparateur de milliers. La valeur ne dépend pas de la
 * langue. Toujours à insérer via `ltr(...)`.
 */
export function fmtAmount(n: number | string | null | undefined): string {
  const v = Number(n || 0);
  return v.toLocaleString('fr-TN', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });
}

/** Devise affichée : code ISO « TND », identique et LTR dans toutes les langues. */
export const CURRENCY = 'TND';

/** Montant + devise, prêt à insérer (déjà isolé LTR). */
export function money(n: number | string | null | undefined): string {
  return ltr(`${fmtAmount(n)} ${CURRENCY}`);
}

/**
 * Formate une date (présentation) dans la langue cible, en conservant des
 * CHIFFRES LATINS (`-u-nu-latn`) pour la cohérence visuelle avec les montants.
 */
export function fmtDate(
  d: Date | string | null | undefined,
  locale: EmailLocale,
): string | null {
  if (!d) return null;
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return null;
  const tag =
    locale === 'ar' ? 'ar-TN-u-nu-latn' : locale === 'en' ? 'en-GB' : 'fr-TN';
  return date.toLocaleDateString(tag, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

/** Lien absolu du front (identique partout). */
export function frontendUrl(): string {
  return process.env.FRONTEND_URL || 'https://mazadtn.com';
}

/** Bouton CTA cohérent (le libellé est déjà localisé par l'appelant). */
export function ctaButton(opts: {
  href: string;
  label: string;
  gradient?: string;
}): string {
  const bg =
    opts.gradient || 'linear-gradient(135deg,#0d4f7c,#1476b0)';
  return `<a href="${opts.href}" style="display:block;text-align:center;background:${bg};color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:14px 24px;border-radius:10px;margin-bottom:20px;">${opts.label} →</a>`;
}

/**
 * Enveloppe HTML complète d'un e-mail (variantes AR/EN). Pose `lang`/`dir`,
 * l'en-tête MazadTN et le corps fourni. Le pied de page contact est ajouté
 * centralement par `EmailService.send()` (localisé via la locale transmise).
 */
export function emailShell(opts: {
  locale: EmailLocale;
  bodyHtml: string;
  headerGradient?: string;
}): string {
  const dir = isRtl(opts.locale) ? 'rtl' : 'ltr';
  const align = isRtl(opts.locale) ? 'right' : 'left';
  const headerBg =
    opts.headerGradient || 'linear-gradient(135deg,#0d4f7c,#1476b0)';
  return `<!DOCTYPE html>
<html lang="${opts.locale}" dir="${dir}">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;direction:${dir};text-align:${align};">
  <div style="max-width:580px;margin:30px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
    <div style="background:${headerBg};padding:24px 32px;">
      <div style="color:#fff;font-size:22px;font-weight:900;direction:ltr;unicode-bidi:isolate;text-align:${align};">MazadTN</div>
      <div style="color:#93c5fd;font-size:12px;">${HEADER_SUBTITLE[opts.locale]}</div>
    </div>
    <div style="padding:28px 32px;">
${opts.bodyHtml}
    </div>
  </div>
</body>
</html>`;
}

// ── Pied de page contact localisé (ajouté dans send()) ──────────────────────
// Le FR reste identique à l'existant (non-régression). AR/EN = variantes.

const FOOTER_LABEL: Record<EmailLocale, { tel: string }> = {
  fr: { tel: 'Tél.' },
  ar: { tel: 'الهاتف' },
  en: { tel: 'Tel.' },
};

export function localizedFooterHtml(locale: EmailLocale): string {
  const dir = isRtl(locale) ? 'rtl' : 'ltr';
  const align = isRtl(locale) ? 'right' : 'center';
  const lbl = FOOTER_LABEL[locale].tel;
  return (
    `<div id="mzd-email-footer" style="margin-top:24px;padding-top:12px;border-top:1px solid #e2e8f0;` +
    `font-family:Arial,sans-serif;font-size:12px;line-height:1.6;color:#94a3b8;text-align:${align};direction:${dir};">` +
    `<strong style="color:#64748b;">MazadTN</strong> — ${MAZADTN_LEGAL.raison} · ${MAZADTN_LEGAL.siege}<br>` +
    `${lbl} <a href="tel:+21626999992" style="color:#64748b;text-decoration:none;" dir="ltr">${MAZADTN_LEGAL.tel}</a> · ` +
    `<a href="mailto:${MAZADTN_LEGAL.email}" style="color:#64748b;text-decoration:none;" dir="ltr">${MAZADTN_LEGAL.email}</a> · ` +
    `<a href="https://${MAZADTN_LEGAL.web}" style="color:#64748b;text-decoration:none;" dir="ltr">${MAZADTN_LEGAL.web}</a>` +
    `</div>`
  );
}

export function localizedFooterText(locale: EmailLocale): string {
  const lbl = FOOTER_LABEL[locale].tel;
  return (
    `\n\n—\nMazadTN — ${MAZADTN_LEGAL.raison} · ${MAZADTN_LEGAL.siege}\n` +
    `${lbl} ${MAZADTN_LEGAL.tel} · ${MAZADTN_LEGAL.email} · ${MAZADTN_LEGAL.web}`
  );
}
