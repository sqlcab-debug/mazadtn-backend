# Phase 5B — 03 · Manual Capture Proof

## Manual capture first (§8/§9)
- `enabled=ON`, `scheduler=OFF`. `POST /capture {lotId}` → snapshot inséré (`quality=COMPLETE`).
- Assertions DB : `captured_at` présent, `snapshot_version`, `source_version` (`lots.counters.v1`), métriques, `quality`, timing d'enchère. **Aucune PII**.

## Immuabilité + AS-OF (§10)
- Snapshots à deux instants (buckets distincts) : AS-OF T1 retourne T1, AS-OF T2 retourne T2. **Aucune réécriture** de T1.
- INSERT `ON CONFLICT DO NOTHING` : un bucket déjà écrit n'est jamais modifié.

## Backdating bloqué (§11)
- `POST /capture {lotId, capturedAt:'2025-01-01'}` → **HTTP 400**. La capture manuelle est **toujours NOW** ; l'API n'accepte aucun paramètre de date.

## Feature / outcome boundary (§12)
- `recordOutcome` sur lot clos → ligne dans `growth_lot_outcome`.
- Les colonnes de `growth_lot_temporal_snapshot` ne contiennent **aucun** `winner/winning/payment/commission/final_bid` → **séparation stricte** prouvée.
