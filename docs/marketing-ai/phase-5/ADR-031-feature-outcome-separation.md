# ADR-031 — Séparation Feature / Outcome

**Statut** : Accepté (Phase 5).

## Décision
Deux structures **strictement séparées** :
- `growth_lot_temporal_snapshot` = **features connues à T** (jamais de label futur) ;
- `growth_lot_outcome` = **labels futurs**, enregistrés uniquement après clôture réelle.
Aucune vue SQL ne fusionne automatiquement outcomes et snapshots historiques. La jointure feature↔label est faite plus tard par le dataset builder GATE 6, avec son propre leakage-guard.

## Conséquences
- Impossible d'exposer par erreur winner/finalBid/payment/commission dans un snapshot pré-enchère.
- `recordOutcome` refuse d'agir avant la fin de la vente (`AUCTION_NOT_ENDED`).
- Champs financiers indisponibles = `null` (jamais fabriqués).
