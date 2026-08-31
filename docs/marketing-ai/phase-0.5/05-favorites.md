# Phase 0.5 — 05 — Favoris serveur

## Module
`src/modules/favorites` (service + controller + module). Domaine métier (ADR-005), gated `growth.favorites.enabled` (OFF défaut → inerte, le front retombe sur localStorage).

## Table
`lot_favorites (id, user_id, lot_id, source, created_at, deleted_at)` — soft delete, unicité sur favoris actifs `uq_lot_favorites_active (user_id, lot_id) WHERE deleted_at IS NULL`.

## API (Bearer requis)
- `GET  /api/favorites` → `{ enabled, lotIds[] }`
- `POST /api/favorites/merge` → fusion idempotente `{ lotIds[] }` (UUID valides uniquement) — **déclaré avant `:lotId`** pour éviter la capture de route.
- `POST /api/favorites/:lotId` → ajoute `{ source? }`
- `DELETE /api/favorites/:lotId` → retire (soft delete)

Réponses toujours `{ enabled: boolean, ... }` : si flag OFF → `enabled:false`, no-op.

## Backward compatibility (front, LotDetail)
- **Anonyme** : localStorage `catalogue_favorites` (inchangé).
- **Authentifié** : serveur = source de vérité. Au chargement du lot : `POST /favorites/merge` (favoris locaux → serveur, idempotent, ne supprime rien) puis `GET /favorites` → état. Toggle : localStorage (repli) + appel serveur best-effort.
- Le cœur reste fonctionnel même si l'API est OFF/indisponible (fail-open, jamais de page blanche).

## Signal Growth
`add` → `lot.favorited` ; `remove` → `lot.unfavorited` (consommés par `growth-interests`, poids `signal.lot.favorited=6` / `signal.lot.unfavorited=1`).

## Tests
`favorites.service.spec.ts` — 6 tests (PASS) : inertie flag OFF (no-op, aucun event), ON (écrit + émet `lot.favorited`/`lot.unfavorited`), list, merge (rejette le bruit, ne garde que les UUID).
