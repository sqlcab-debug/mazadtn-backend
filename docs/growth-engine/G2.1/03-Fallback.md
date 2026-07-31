# G2.1 — 03 · Fallback

> **Objet** : garantir un contenu même sans utilisateur / sans recommandation.

## 1. Stratégies (Phase 4)

| Stratégie | Contenu |
|-----------|---------|
| `reco_anonymous` | Recommendation Core en mode anonyme (popularité/récence/disponibilité) |
| `popular_sales` | Ventes les plus enchéries (actives/à venir) |
| `recent_sales` | Ventes récentes |
| `ending_soon` | Ventes proches de la fin (< 72 h) |
| `catalog` | Lots actifs récents à forte activité |
| `none` | Rien |

## 2. Application

`PlacementService.resolve` tente d'abord le **Recommendation Core**. Si `items` est vide
(utilisateur froid, catalogue restreint), il applique la **stratégie de fallback** du
placement (`growth_placements.fallback`) → `decision = fallback`.

Chaque item de fallback porte une **raison** explicable (« vente populaire », « proche de la
fin », « lot actif populaire »).

## 3. Sans utilisateur

Un visiteur anonyme obtient : `reco_anonymous` (pour les placements de reco) ou des listes
catalogue (populaires/récentes/proches fin). Déterministe et explicable.

## 4. Robustesse

`PlacementFallbackService` : lecture seule du catalogue, toutes requêtes en try/catch
(catalogue vide → listes vides, jamais d'erreur). Réutilise `RecommendationService.
recommendAnonymous` — aucune logique de scoring dupliquée.
