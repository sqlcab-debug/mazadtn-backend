# Phase 5 — 08 · Retention & Storage

Code : `retention.ts`.

## Rétention (§30)
`DEFAULT_RETENTION` : conserver les snapshots des ventes actives jusqu'à l'outcome ; `keepDays = 730` (24 mois, couvre plusieurs cycles de backtest) ; **outcomes jamais supprimés**. On ne supprime pas prématurément des données nécessaires aux futurs backtests.

## Estimation de stockage (§31) — HYPOTHÈSES EXPLICITES (aucun volume MazadTN réel inventé)
`estimateStorage({ activeLots, snapshotsPerLotPerDay, bytesPerRow })` :
- Exemple (hypothèses) : 500 lots actifs × 48 snapshots/j (capture 30 min) × ~300 o
  - ≈ **24 000 snapshots/jour**, ~720 k/mois, ~8,76 M/an
  - ≈ **~2,5 Go/an** (à ces hypothèses).
- **Note** : hypothèses à remplacer par les volumes réels une fois la collecte lancée. MazadTN étant à volume modeste, l'ordre de grandeur réel sera bien inférieur.

## Indexation (§29)
`(lot_id, captured_at)`, `(sale_id, captured_at)`, `(auction_phase)`, `(captured_at)`, plus l'unique `(lot_id, bucket, snapshot_version)`.
