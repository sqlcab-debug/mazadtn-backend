/**
 * Prix de réserve — logique métier centralisée (pure, testable sans base).
 *
 * Contexte : une enchère judiciaire peut définir un `reserve_price`. Un lot ne
 * peut être ADJUGÉ que si la meilleure offre atteint (>=) ce prix de réserve.
 * Historiquement, ce champ était STOCKÉ mais JAMAIS comparé : tout lot ayant au
 * moins une enchère était déclaré « sold » (paiement + mail « gagnant »), même
 * sous la réserve. Cette fonction rend la règle effective.
 *
 * Règle :
 *  - Pas de réserve (null / '' / 0 / non numérique) → réputée ATTEINTE
 *    (préserve le comportement antérieur des lots sans réserve).
 *  - Réserve définie (> 0) → atteinte uniquement si l'offre courante >= réserve.
 *  - Offre non numérique alors qu'une réserve existe → NON atteinte (prudence).
 */
export function isReserveMet(
  currentPrice: number | string | null | undefined,
  reservePrice: number | string | null | undefined,
): boolean {
  const reserve = Number(reservePrice);
  if (
    reservePrice === null ||
    reservePrice === undefined ||
    reservePrice === '' ||
    !Number.isFinite(reserve) ||
    reserve <= 0
  ) {
    return true; // aucune réserve exploitable → réputée atteinte
  }

  const price = Number(currentPrice);
  if (!Number.isFinite(price)) return false; // réserve définie mais offre illisible
  return price >= reserve;
}

/**
 * Règle « plus de hausse du meneur une fois la réserve atteinte » (2026-11).
 *
 * Vrai UNIQUEMENT si une réserve EXPLOITABLE (> 0) existe ET que le montant
 * EFFECTIF courant (prix du lot) l'atteint/la dépasse. Diffère de `isReserveMet`
 * qui renvoie `true` quand il n'y a PAS de réserve : ici, un lot SANS réserve
 * renvoie `false` → le blocage du meneur ne s'applique JAMAIS aux lots sans
 * réserve. Le seuil s'évalue sur le prix EFFECTIF (jamais un plafond privé).
 */
export function isReserveReachedEffective(
  currentPrice: number | string | null | undefined,
  reservePrice: number | string | null | undefined,
): boolean {
  const reserve = Number(reservePrice);
  if (
    reservePrice === null ||
    reservePrice === undefined ||
    reservePrice === '' ||
    !Number.isFinite(reserve) ||
    reserve <= 0
  ) {
    return false; // pas de réserve exploitable → blocage meneur inapplicable
  }
  const price = Number(currentPrice);
  if (!Number.isFinite(price)) return false;
  return price >= reserve;
}
