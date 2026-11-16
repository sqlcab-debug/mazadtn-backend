# Phase 5 — 01 · Temporal Data Model

Code : `temporal.types.ts`, `temporal-collection.ddl.ts`.

## `growth_lot_temporal_snapshot` (features à T, IMMUABLE — §4)
`id, lot_id, sale_id, captured_at, auction_start_at, auction_end_at, auction_phase, hours_to_end, checkpoint_label, lot_views, unique_visitors, favorites, registrations, bidders, bids, marketing_readiness, tracking_quality, attribution_quality, campaign_exists, campaign_status, quality, quality_reasons, capture_trigger, bucket, snapshot_version, source_version, created_at`.
- **AUCUNE PII** (§21) — que des agrégats/métier.
- Idempotence : `UNIQUE (lot_id, bucket, snapshot_version)` (§11).
- Index : `(lot_id, captured_at)`, `(sale_id, captured_at)`, `(auction_phase)`, `(captured_at)` (§29).

## `growth_lot_outcome` (labels futurs, SÉPARÉ — §22/§23)
`lot_id (PK), sale_id, auction_ended_at, had_bidder, bidder_count, bid_count, sold, winning_bid_amount, payment_completed, commission_amount, outcome_recorded_at`. Rempli **après** clôture. `winning_bid_amount`/`payment_completed`/`commission_amount` = **null** tant qu'indisponibles (financier incomplet — jamais fabriqués).

## Versioning
`snapshot_version` (schéma) + `source_version` (`lots.counters.v1`, sémantique des compteurs) → reproductibilité.

## Frontière stricte (§24/§25)
Snapshot = features connues à T. Outcome = label futur. Le dataset builder GATE 6 les jointe *ultérieurement*. **Aucune vue SQL** ne fusionne outcomes et snapshots historiques.
