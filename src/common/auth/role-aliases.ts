/**
 * P0-16 — Source unique de vérité pour le rôle huissier et ses alias legacy.
 *
 * `bailiff` est la valeur CANONIQUE. `huissier` et `auctioneer` sont des ALIAS
 * legacy tolérés (anciens tokens JWT + lignes DB non migrées). Ce module
 * remplace les ~6 définitions dupliquées (« split-brain ») repérées par
 * l'audit P0-16 : guards, enums, constantes locales, fragments SQL.
 *
 * ⚠ NE JAMAIS retirer un alias de cette liste : il reste consommé par les
 *   chemins de LECTURE/VÉRIFICATION (RolesGuard, MfaEnforcementGuard, SQL
 *   FLOW_B, conflit d'intérêt). La normalisation au sign-time du JWT garantit
 *   que les NOUVEAUX tokens portent `bailiff` ; les anciens restent acceptés.
 *   Le nettoyage des données (UPDATE users) est une étape SÉPARÉE et différée.
 */

/** Valeur canonique du rôle huissier. */
export const BAILIFF_CANONICAL = 'bailiff';

/** Valeur canonique + alias legacy (toujours comparés en minuscules). */
export const BAILIFF_ROLE_ALIASES: readonly string[] = [
  'bailiff',
  'huissier',
  'auctioneer',
];

/** true si `raw` désigne un huissier, quel que soit l'alias utilisé. */
export function isBailiffRole(raw?: string | null): boolean {
  return BAILIFF_ROLE_ALIASES.includes(String(raw || '').toLowerCase());
}

/**
 * Normalise un rôle : minuscule + alias huissier → `bailiff`.
 * Identité (en minuscule) pour tout autre rôle. `normalizeRole('')` → `''`.
 */
export function normalizeRole(raw?: string | null): string {
  const r = String(raw || '').toLowerCase();
  return isBailiffRole(r) ? BAILIFF_CANONICAL : r;
}

/**
 * Fragment SQL `'bailiff', 'huissier', 'auctioneer'` pour les clauses IN(...).
 * Valeurs CONSTANTES connues (aucune entrée utilisateur) → interpolation sûre.
 */
export const BAILIFF_ROLES_SQL_IN: string = BAILIFF_ROLE_ALIASES.map(
  (r) => `'${r}'`,
).join(', ');
