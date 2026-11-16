/**
 * public-lot.serializer — masquage des champs CONFIDENTIELS d'un lot avant
 * sérialisation vers un client non autorisé (anonyme / acheteur).
 *
 * Cause : les endpoints publics `/lots*` renvoyaient l'entité Lot brute, exposant
 * `reservePrice` (prix de réserve, CONFIDENTIEL) à tout visiteur (DevTools/curl).
 *
 * Politique :
 *   - Rôles autorisés (admin / super_admin / superviseur / huissier) → lot COMPLET
 *     (ces espaces gèrent/valident les lots et ont besoin de la réserve).
 *   - Anonyme / acheteur → champs confidentiels RETIRÉS (la clé n'existe pas,
 *     pas seulement `null`).
 *   - Le vendeur propriétaire voit sa réserve via l'espace vendeur (endpoints
 *     seller-space dédiés), pas via `/lots` → non concerné ici.
 *
 * Principe anti-fuite : liste EXPLICITE des champs confidentiels + test de
 * sécurité associé. Toute nouvelle propriété sensible de l'entité Lot doit être
 * ajoutée ici (et couverte par le test).
 */

/** Champs à ne JAMAIS exposer à un client non autorisé (clé supprimée). */
export const CONFIDENTIAL_LOT_FIELDS = [
  'reservePrice',
  'reserve_price',
] as const;

/** Rôles autorisés à voir les champs confidentiels d'un lot via `/lots*`. */
const RESERVE_VIEWER_ROLES = new Set([
  'admin',
  'super_admin',
  'supervisor',
  'bailiff',
]);

/** Normalise un rôle (minuscule + alias courants) pour la comparaison. */
function normalize(role: unknown): string {
  const r = String(role || '').toLowerCase().trim();
  if (r === 'superadmin') return 'super_admin';
  if (r === 'huissier' || r === 'auctioneer') return 'bailiff';
  if (r === 'vendor') return 'seller';
  if (r === 'encherisseur') return 'buyer';
  return r;
}

/** L'appelant (req.user) peut-il voir les champs confidentiels ? */
export function canViewConfidentialLot(user: any): boolean {
  if (!user) return false;
  return RESERVE_VIEWER_ROLES.has(normalize(user.role));
}

/** Copie superficielle d'un lot SANS les champs confidentiels (clés supprimées). */
export function stripConfidentialLot<T extends Record<string, any>>(lot: T): Partial<T> {
  if (!lot || typeof lot !== 'object') return lot;
  const copy: Record<string, any> = { ...lot };
  for (const f of CONFIDENTIAL_LOT_FIELDS) delete copy[f];
  return copy as Partial<T>;
}

/** Sérialise UN lot selon le viewer (req.user). */
export function serializeLotForViewer<T extends Record<string, any>>(lot: T, user: any): T | Partial<T> {
  if (!lot || typeof lot !== 'object') return lot;
  return canViewConfidentialLot(user) ? lot : stripConfidentialLot(lot);
}

/** Sérialise une LISTE de lots selon le viewer (passe-plat si non-tableau). */
export function serializeLotsForViewer(lots: any, user: any): any {
  if (!Array.isArray(lots)) return serializeLotForViewer(lots, user);
  if (canViewConfidentialLot(user)) return lots;
  return lots.map((l) => stripConfidentialLot(l));
}
