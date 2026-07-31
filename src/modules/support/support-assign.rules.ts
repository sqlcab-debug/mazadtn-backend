/**
 * Support-Assign — matrice de règles d'assignation (fonction PURE, testable sans DB).
 *
 * ADMIN/SUPER_ADMIN → Superviseur, Huissier, Vendeur
 * SUPERVISEUR       → Huissier, Vendeur, autre Superviseur
 * HUISSIER          → Superviseur (uniquement)
 * VENDEUR           → Superviseur, Huissier (uniquement si ticket lié à SA vente — vérifié séparément)
 * ACHETEUR          → aucune assignation
 */

const BAILIFF_ALIASES = ['bailiff', 'huissier', 'auctioneer'];
const SELLER_ALIASES = ['seller', 'vendeur', 'vendor'];

/** Normalise les alias de rôle vers la valeur canonique. */
export function normRole(role: string | null | undefined): string {
  const r = String(role || '').toLowerCase().trim();
  if (BAILIFF_ALIASES.includes(r)) return 'bailiff';
  if (SELLER_ALIASES.includes(r)) return 'seller';
  if (['superadmin', 'administrator'].includes(r)) return 'admin';
  return r;
}

/** Cibles autorisées par rôle acteur (après normalisation). */
const ASSIGN_MATRIX: Record<string, string[]> = {
  super_admin: ['supervisor', 'bailiff', 'seller'],
  admin: ['supervisor', 'bailiff', 'seller'],
  supervisor: ['bailiff', 'seller', 'supervisor'],
  bailiff: ['supervisor'],
  seller: ['supervisor', 'bailiff'],
};

/** Rôles que `actorRole` peut viser. */
export function allowedTargetRoles(actorRole: string): string[] {
  return ASSIGN_MATRIX[normRole(actorRole)] || [];
}

/** `actorRole` peut-il assigner vers `targetRole` ? (matrice seule, hors règle « propre vente ».) */
export function canAssign(actorRole: string, targetRole: string): boolean {
  return allowedTargetRoles(actorRole).includes(normRole(targetRole));
}

/** Le vendeur ne peut assigner que sur un ticket lié à sa propre vente / dont il est le demandeur. */
export function sellerNeedsOwnSale(actorRole: string): boolean {
  return normRole(actorRole) === 'seller';
}
