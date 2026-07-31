/**
 * Logique KYC pour enchérir — pure, sans dépendance (testable, partagée entre
 * BidsService — enforcement — et DocumentsController — bid-eligibility).
 * Cascade : réglage de la vente (kyc_mode) → réglage global.
 * Voir docs/business-rules/RG-kyc-encherir.md.
 */

export type SaleKycMode = 'inherit' | 'required' | 'not_required';

/**
 * Résout si le KYC est requis pour une vente : le réglage de la vente l'emporte
 * sur le global. 'inherit' / null → suit le global.
 */
export function resolveKycRequired(params: {
  globalKyc: boolean;
  saleKycMode: SaleKycMode | string | null | undefined;
}): boolean {
  if (params.saleKycMode === 'required') return true;
  if (params.saleKycMode === 'not_required') return false;
  return params.globalKyc === true;
}

/**
 * Gate final : l'enchère est-elle bloquée faute de pièce d'identité validée ?
 * Bloque si KYC requis, acteur non admin, et pas de pièce validée.
 */
export function kycBlocksBid(params: {
  kycRequired: boolean;
  isAdmin: boolean;
  hasValidatedId: boolean;
}): boolean {
  if (params.isAdmin) return false;
  return params.kycRequired && !params.hasValidatedId;
}
