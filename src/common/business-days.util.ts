/**
 * Utilitaire pur — calcul du délai de paiement en JOURS OUVRABLES.
 *
 * `addBusinessDays(from, n)` avance de `n` jours ouvrables à partir de `from`,
 * en sautant les week-ends (samedi & dimanche). L'heure de `from` est préservée.
 *
 * ⚠️ Les JOURS FÉRIÉS tunisiens NE SONT PAS exclus (uniquement les week-ends).
 * Ajouter un calendrier de fériés ici si besoin ultérieurement.
 *
 * Le jour de semaine est évalué dans le fuseau du process (prod : TZ=Africa/Tunis),
 * ce qui correspond bien à la notion de « jour ouvrable » en Tunisie.
 */
export function addBusinessDays(from: Date, businessDays: number): Date {
  const d = new Date(from.getTime());
  let remaining = Math.max(0, Math.floor(businessDays));
  while (remaining > 0) {
    d.setDate(d.getDate() + 1);
    const day = d.getDay(); // 0 = dimanche … 6 = samedi
    if (day !== 0 && day !== 6) remaining--;
  }
  return d;
}

/** Délai de paiement accordé pour régler un lot gagné, en jours ouvrables. */
export const PAYMENT_DEADLINE_BUSINESS_DAYS = 3;
