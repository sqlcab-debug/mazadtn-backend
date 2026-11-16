# Phase 5 — 06 · Outcomes (labels futurs)

Code : `growth_lot_outcome` (DDL), `recordOutcome()`.

## Principe (§22/§23/§24)
Les LABELS FUTURS sont enregistrés dans une table **séparée**, **uniquement après** que l'outcome soit réellement connu (clôture). Jamais dans un snapshot pré-enchère.

## `recordOutcome(lotId, now)`
- Refuse si la vente n'est **pas** terminée (`AUCTION_NOT_ENDED`) → aucun label prématuré.
- Champs réellement disponibles : `had_bidder`, `bidder_count`, `bid_count`, `sold`, `auction_ended_at`.
- `winning_bid_amount`, `payment_completed`, `commission_amount` = **null** (financier incomplet — jamais fabriqués — §104 GATE 6).
- Upsert `ON CONFLICT (lot_id)` : l'outcome peut être ré-enregistré (données financières complétées plus tard) sans dupliquer.

## Séparation prouvée (E2E §67/§79)
Après `recordOutcome`, l'historique de snapshots du lot ne contient **aucun** champ `winner/winning/payment/commission/final` ; l'outcome est bien dans `growth_lot_outcome` (table dédiée).
