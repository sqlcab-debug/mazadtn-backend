/**
 * PHASE 7 — Résolution de la langue des communications transactionnelles.
 *
 * 100 % ADDITIF. Ne modifie NI le schéma PostgreSQL, NI un contrat API : lit
 * uniquement la préférence persistée `users.language_code` (déjà existante).
 *
 * Ordre de résolution (cf. GO Phase 7 §4) :
 *   1. langue explicitement associée à la communication (paramètre `explicit`),
 *      si le mécanisme existe à l'avenir ;
 *   2. langue persistée du destinataire (`users.language_code`) ;
 *   3. repli `fr`.
 *
 * La langue du destinataire NE DÉPEND JAMAIS de la langue de l'administrateur
 * ayant déclenché l'événement, ni d'une session navigateur active.
 */

export type EmailLocale = 'fr' | 'ar' | 'en';

export const SUPPORTED_EMAIL_LOCALES: readonly EmailLocale[] = ['fr', 'ar', 'en'];

export const DEFAULT_EMAIL_LOCALE: EmailLocale = 'fr';

/** `true` si la locale s'écrit de droite à gauche. */
export function isRtl(locale: EmailLocale): boolean {
  return locale === 'ar';
}

/**
 * Normalise une valeur libre (`ar`, `ar-TN`, `AR_tn`, `en-US`, `fr-FR`, …) vers
 * une locale supportée. Toute valeur inconnue / vide / nulle → `fr` (repli sûr).
 * Compatibilité ascendante : les anciennes valeurs non reconnues ne cassent rien.
 */
export function normalizeLocale(
  raw: string | null | undefined,
): EmailLocale {
  if (!raw) return DEFAULT_EMAIL_LOCALE;
  const v = String(raw).trim().toLowerCase().replace(/_/g, '-');
  if (!v) return DEFAULT_EMAIL_LOCALE;
  // Préfixe de langue uniquement (avant le premier tiret) : 'ar-tn' → 'ar'.
  const primary = v.split('-')[0];
  if (primary === 'ar') return 'ar';
  if (primary === 'en') return 'en';
  if (primary === 'fr') return 'fr';
  return DEFAULT_EMAIL_LOCALE;
}

/** Minimal shape — accepte une entité User ou tout objet exposant la préférence. */
export interface RecipientLike {
  languageCode?: string | null;
  language_code?: string | null;
}

/**
 * Résout la locale d'une communication.
 *  - `explicit` : locale explicitement attachée à la communication (prioritaire) ;
 *  - `recipient` : destinataire porteur de `language_code` persisté.
 * Retombe sur `fr` si rien n'est exploitable.
 */
export function resolveEmailLocale(
  recipient?: RecipientLike | null,
  explicit?: string | null,
): EmailLocale {
  if (explicit) return normalizeLocale(explicit);
  const persisted = recipient?.languageCode ?? recipient?.language_code ?? null;
  return normalizeLocale(persisted);
}
