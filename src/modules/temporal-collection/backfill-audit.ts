import { BackfillAssessment } from './temporal.types';

/**
 * Audit de reconstructibilité du BACKFILL (§32/§33/§34). RÈGLE ABSOLUE : ne JAMAIS
 * fabriquer d'historique. Un backfill n'est possible QUE si des événements historiques
 * horodatés permettent réellement de reconstruire une métrique à un instant passé.
 *
 * Sur MazadTN, les compteurs actuels (`view_count`/`bid_count`) sont cumulés SANS journal
 * temporel exploitable par lot → NOT_RECONSTRUCTIBLE. On ne répartit jamais un compteur
 * actuel sur J-7/J-3/J-1 (§34).
 */
export interface EventSourceAvailability {
  /** Existe-t-il un journal d'événements horodatés par lot pour ce champ ? */
  bids: boolean;            // mazadtn.bids possède created_at par enchère
  registrations: boolean;   // sale_registrations horodatées ?
  views: boolean;           // journal de vues horodatées par lot ?
  favorites: boolean;       // lot_favorites horodatés (created_at/deleted_at)
}

export function assessBackfill(avail: EventSourceAvailability): BackfillAssessment[] {
  return [
    mk('bids', avail.bids, 'reconstructible depuis mazadtn.bids.created_at (COUNT ≤ T)', 'aucun horodatage par enchère'),
    mk('bidders', avail.bids, 'reconstructible depuis mazadtn.bids (DISTINCT bidder, created_at ≤ T)', 'aucun horodatage par enchère'),
    mk('registrations', avail.registrations, 'reconstructible si sale_registrations horodatées', 'inscriptions non horodatées de façon fiable'),
    mk('favorites', avail.favorites, 'partiellement reconstructible via lot_favorites.created_at/deleted_at', 'favoris non horodatés'),
    { field: 'lotViews', reconstructibility: 'NOT_RECONSTRUCTIBLE', reason: 'compteur cumulé sans journal de vues horodatées → NE PAS fabriquer' },
    { field: 'uniqueVisitors', reconstructibility: 'NOT_RECONSTRUCTIBLE', reason: 'non historisé par lot' },
  ];
}

function mk(field: string, ok: boolean, yes: string, no: string): BackfillAssessment {
  return ok
    ? { field, reconstructibility: field === 'favorites' ? 'PARTIALLY_RECONSTRUCTIBLE' : 'RECONSTRUCTIBLE', reason: yes }
    : { field, reconstructibility: 'NOT_RECONSTRUCTIBLE', reason: no };
}

/** Résumé global : y a-t-il au moins un champ reconstructible ? */
export function backfillSummary(assessments: BackfillAssessment[]) {
  const reconstructible = assessments.filter((a) => a.reconstructibility === 'RECONSTRUCTIBLE').map((a) => a.field);
  const partial = assessments.filter((a) => a.reconstructibility === 'PARTIALLY_RECONSTRUCTIBLE').map((a) => a.field);
  const not = assessments.filter((a) => a.reconstructibility === 'NOT_RECONSTRUCTIBLE').map((a) => a.field);
  return { reconstructible, partial, not, anyReconstructible: reconstructible.length > 0 };
}
