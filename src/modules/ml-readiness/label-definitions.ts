import { LabelDefinition } from './ml-readiness.types';

const DAY = 86400000;

/**
 * Définitions de LABELS calculables — jamais utilisées comme feature d'une prédiction
 * antérieure (voir leakage-guard). Un label n'est connu qu'après sa fenêtre d'observation.
 */
export const LABEL_DEFINITIONS: Record<string, LabelDefinition> = {
  LOT_GETS_BIDDER: {
    name: 'LOT_GETS_BIDDER',
    description: 'Le lot obtient ≥ 1 enchérisseur distinct avant la clôture.',
    observationWindowMs: 30 * DAY,
    computable: true,
    reason: 'Dérivable de mazadtn.bids (bidder distinct) + clôture.',
  },
  LOT_GETS_MULTIPLE_BIDDERS: {
    name: 'LOT_GETS_MULTIPLE_BIDDERS',
    description: 'Le lot obtient ≥ 2 enchérisseurs distincts avant la clôture.',
    observationWindowMs: 30 * DAY,
    computable: true,
    reason: 'Dérivable de mazadtn.bids (COUNT DISTINCT bidder ≥ 2).',
  },
  LOT_SOLD: {
    name: 'LOT_SOLD',
    description: 'Le lot est adjugé (statut sold / prix de réserve atteint).',
    observationWindowMs: 30 * DAY,
    computable: true,
    reason: 'Dérivable de lots.status = sold — mais dépend du prix de réserve/paiement.',
  },
  REGISTRATION_TO_BIDDER: {
    name: 'REGISTRATION_TO_BIDDER',
    description: 'Au moins un inscrit à la vente devient enchérisseur du lot.',
    observationWindowMs: 30 * DAY,
    computable: false,
    reason: 'Nécessite la liaison inscription↔enchère par lot, non fiable actuellement.',
  },
  HIGH_PRIORITY_MARKETING_NEED: {
    name: 'HIGH_PRIORITY_MARKETING_NEED',
    description: 'Le lot a réellement sous-performé (aucun enchérisseur) → besoin marketing avéré.',
    observationWindowMs: 30 * DAY,
    computable: true,
    reason: 'Proxy = NOT LOT_GETS_BIDDER, calculable ; permet de valider le Rule Engine.',
  },
};

export function getLabel(name: string): LabelDefinition {
  const l = LABEL_DEFINITIONS[name];
  if (!l) throw new Error(`Label inconnu: ${name}`);
  return l;
}

/** Un label est-il observable à `now` pour un instant de décision donné ? */
export function isLabelObservable(def: LabelDefinition, decisionInstantMs: number, auctionEndMs: number | null, now: number): boolean {
  // Le label ne devient connu qu'après la clôture (et jamais avant l'instant de décision).
  if (auctionEndMs == null) return false;
  if (auctionEndMs <= decisionInstantMs) return false; // clôture déjà passée à T → pas un futur
  return auctionEndMs <= now;
}
