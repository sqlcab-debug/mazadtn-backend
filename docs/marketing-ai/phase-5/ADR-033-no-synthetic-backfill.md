# ADR-033 — Pas de backfill synthétique

**Statut** : Accepté (Phase 5).

## Décision
On ne **fabrique jamais** l'historique manquant. Interdit de répartir un compteur actuel sur J-7/J-3/J-1. Un backfill n'est possible **que** si des événements horodatés permettent réellement de reconstruire une métrique à un instant passé ; sinon le champ est classé `NOT_RECONSTRUCTIBLE`. `backfillAudit()` produit ce classement (read-only) ; le flag `backfill.enabled` reste OFF.

## Conséquences
- `lotViews`/`uniqueVisitors` (cumulés, non journalisés) = NOT_RECONSTRUCTIBLE → collecte **en avant** seulement.
- Aucune donnée inventée n'entre dans un futur dataset ML.
- Honnêteté : la readiness reflète l'historique **réel**, pas un passé reconstitué.
