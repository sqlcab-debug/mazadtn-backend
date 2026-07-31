/**
 * VERROUILLAGE VENTE + LOTS — logique PURE (source unique de vérité).
 *
 * Règles métier validées par le user (2026-07-17) :
 *  1. Dès l'assignation à l'huissier (sales.status = 'legal_review'), le CONTENU de la vente et
 *     de ses lots est GELÉ — SEULES les dates de début/fin restent modifiables (le superviseur
 *     arbitre les dates tant que la vente n'est pas publiée).
 *  2. Après publication (statuts « verrouillés »), TOUT est verrouillé, **dates comprises**.
 *
 * IMPORTANT — périmètre : ces gardes protègent les mutations HUMAINES (HTTP). Les transitions
 * SYSTÈME (cron de clôture) passent en SQL brut et ne traversent PAS ces services : elles ne
 * sont donc jamais bloquées par ce verrou.
 *
 * Testé par src/common/sale-lock.spec.ts
 */

/** Statuts où le CONTENU est gelé mais les DATES restent modifiables (révision juridique). */
export const SALE_CONTENT_FROZEN_STATUSES: string[] = ['legal_review'];

/**
 * Statuts où TOUT est verrouillé, dates comprises (publication et au-delà).
 * Source unique : consommé par SalesService (ex-LOCKED_STATUSES) et par les gardes de lots.
 */
export const SALE_FULLY_LOCKED_STATUSES: string[] = [
  'active',
  'upcoming',
  'published',
  'sold',
  'unsold',
  'closed',
  'cancelled',
  'finished',
  'ended',
];

/** Champs de dates tolérés pendant la révision juridique (camelCase + snake_case). */
export const SALE_DATE_FIELDS: string[] = ['startsAt', 'starts_at', 'endsAt', 'ends_at'];

const norm = (s: any): string => String(s ?? '').toLowerCase();

/** Vente en révision juridique : contenu gelé, dates encore modifiables. */
export function isSaleContentFrozen(status: any): boolean {
  return SALE_CONTENT_FROZEN_STATUSES.includes(norm(status));
}

/** Vente publiée/clôturée : tout verrouillé, dates comprises. */
export function isSaleFullyLocked(status: any): boolean {
  return SALE_FULLY_LOCKED_STATUSES.includes(norm(status));
}

/**
 * Toute mutation de LOT (création, modification, duplication, suppression) est interdite
 * dès que la vente parente est en révision juridique OU publiée/clôturée.
 * Les lots n'ont pas de dérogation « dates » : le gel est total.
 */
export function isLotMutationLocked(status: any): boolean {
  return isSaleContentFrozen(status) || isSaleFullyLocked(status);
}

/**
 * Champs non-date RÉELLEMENT fournis dans un patch (règle « dates seulement »).
 *
 * ⚠️ On ignore les clés dont la valeur est `undefined` : le contrôleur reçoit un **instance de
 * DTO** (class-validator/transformer). Avec `target: ES2023` (useDefineForClassFields), TOUTES
 * les propriétés du DTO existent sur l'instance (à `undefined` si non envoyées). Compter
 * `Object.keys` sans filtrer rejetterait un patch « dates seulement » à tort (il verrait title,
 * slug, … tous undefined). `update()` applique de toute façon les champs conditionnellement
 * (`if (data.X !== undefined)`), donc un champ undefined = « non fourni ».
 */
export function nonDateFields(patch: Record<string, any> | null | undefined): string[] {
  const p = patch ?? {};
  return Object.keys(p).filter((k) => !SALE_DATE_FIELDS.includes(k) && p[k] !== undefined);
}

/** Le patch ne touche-t-il QUE des dates ? (un patch vide est considéré comme dates-only) */
export function isDatesOnlyPatch(patch: Record<string, any> | null | undefined): boolean {
  return nonDateFields(patch).length === 0;
}
