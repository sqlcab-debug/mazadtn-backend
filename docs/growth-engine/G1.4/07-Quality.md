# G1.4 — 07 · Quality Engine

> **Objet** : détecter les problèmes SEO avant toute publication. **Shadow**, lecture seule.

## 1. Problèmes détectés (Phase 8)

| Code | Détection |
|------|-----------|
| `empty_page` | `item_count = 0` |
| `missing_canonical` | canonical absent |
| `missing_meta` | title ou description absent |
| `description_short` | description < 70 caractères |
| `description_long` | description > 160 caractères |
| `invalid_jsonld` | un nœud JSON-LD invalide (validation Schema.org) |
| `duplicate` | canonical/chemin en double (ensemble de pages) |
| `redirect_loop` | boucle dans `growth_seo_redirects` |
| `orphan_page` / `not_found_404` | prévus (pages sans lien / cibles 404) |

## 2. Niveaux

- **checkPage(page)** : pur, retourne les problèmes d'une page → conditionne le statut
  (`ready` si aucun, sinon `incomplete`).
- **findDuplicates(pages)** : doublons de canonical sur l'ensemble.
- **findRedirectLoops(redirects)** : parcours borné (≤ 50 sauts) pour détecter les cycles.

## 3. SEO Health

`SeoService.health()` agrège : pages par statut + score moyen, nombre de doublons, boucles
de redirection, comptage par type de problème. Exposé via
`GET /api/admin/growth/seo/health`.

## 4. Rôle : porte de publication

Une page ne devient `ready` (publiable) que si `checkPage` ne relève **aucun** problème
bloquant. C'est la **garantie qualité** avant toute publication réelle future.

## 5. Pureté

`SeoQualityService` est **pur** (hors `health` qui lit la base) → testable et déterministe.
