# ADR-030 — Immuabilité & sémantique AS-OF

**Statut** : Accepté (Phase 5).

## Décision
Un snapshot est **immuable** : il représente ce qui était connu à `captured_at` et n'est jamais recalculé avec des données futures (pas d'UPDATE du passé ; INSERT `ON CONFLICT DO NOTHING`). La lecture historique se fait via `getSnapshotAsOf(lotId, ts)` = dernier snapshot `captured_at ≤ ts`. On ne présente jamais l'état présent comme s'il existait dans le passé.

## Conséquences
- Pas de fuite temporelle par réécriture.
- Les métriques fenêtrées se dérivent par différence de snapshots (jamais un compteur cumulé lu comme fenêtré).
- Manual capture = NOW uniquement (backdating refusé, 400).
