# ADR-029 — Modèle de snapshot temporel

**Statut** : Accepté (Phase 5).

## Contexte
Le GATE 6 a identifié `NO_TEMPORAL_HISTORY` : les compteurs sont cumulés sans série temporelle. Il faut une couche d'historisation pour produire des datasets ML honnêtes.

## Décision
Créer `growth_lot_temporal_snapshot` : une ligne = l'état d'un lot (features agrégées) à un `captured_at`. Table additive, sans FK dure, aucune PII, idempotente via `UNIQUE (lot_id, bucket, snapshot_version)`. On réutilise le Growth Engine (config/events/RBAC/schedule) ; **aucun second système analytics**.

## Conséquences
- L'AS-OF passé devient reconstructible **en avant** (à partir de la mise en service).
- Versioning (`snapshot_version`, `source_version`) → reproductibilité.
- Aucune donnée métier modifiée ; inertes tant que le flag est OFF.
