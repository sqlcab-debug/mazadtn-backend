# ADR-005 — Propriété du domaine Favoris

**Statut** : Accepté (Phase 0.5). **Date** : 2026-08-30.

## Contexte
Les favoris n'existaient qu'en `localStorage`. Où placer la capacité serveur ? Dans `growth-interests` ou en domaine métier ?

## Décision
**Domaine métier `favorites`** (nouveau module `src/modules/favorites`, table `lot_favorites`), PAS dans `growth-interests`.
- Raison : un favori est une **action utilisateur métier** (comme un lot ou une enchère), pas un artefact du moteur d'intérêts. `growth-interests` **consomme** le signal, il ne le **possède** pas.
- Le module Favoris **émet** `lot.favorited` / `lot.unfavorited` ; `growth-interests` est **étendu** pour les ingérer (nouveaux poids `signal.lot.favorited/unfavorited`).
- Soft delete (`deleted_at`) → re-add possible ; unicité sur favoris actifs.
- Gated `growth.favorites.enabled` (OFF défaut → endpoints inertes, le front retombe sur localStorage).

## Conséquences
- Séparation nette : action métier (favorites) vs signal d'intérêt (growth-interests). Respecte EXTEND BEFORE CREATE (interests étendu, favorites = nouvelle responsabilité métier légitime).
