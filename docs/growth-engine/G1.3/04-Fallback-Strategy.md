# G1.3 — 04 · Fallback Strategy

> **Objet** : servir des recommandations **explicables** quand l'utilisateur n'a pas de
> profil d'intérêt, ou pour un visiteur anonyme.

## 1. Déclenchement

| Raison (`FallbackReason`) | Quand |
|---------------------------|-------|
| `no_interest_profile` | utilisateur connecté sans scores d'intérêt |
| `anonymous_visitor` | visiteur non connecté |
| `empty_result` | résultat personnalisé vide |

## 2. Contenu (tout explicable)

`FallbackService.compute(reason, scope)` retourne :

- **items** : recommandations via `reco.recommendAnonymous(scope)` — contexte d'intérêt
  vide → score piloté par **popularité / récence / disponibilité** (déjà explicable, chaque
  item porte son détail).
- **supplementary** :
  - `popularCategories` — catégories populaires (activité d'enchères des lots actifs) ;
  - `endingSoonSales` — ventes proches de la fin (< 72 h) ;
  - `recentActiveLots` — lots actifs récents à forte activité (`bids×2 + vues/10`).
- **explanation** : libellé de la raison (« Aucun profil d'intérêt — repli sur
  popularité/récence », etc.).

## 3. Propriétés

- **Explicable** : aucune boîte noire ; le fallback réutilise le scorer transparent du Core
  + des agrégats SQL lisibles.
- **Déterministe** : mêmes lots + mêmes poids → même repli.
- **Sans effet de bord** : lecture seule du catalogue ; ne persiste rien par lui-même.
- **Dégradation gracieuse** : un catalogue vide → listes vides, jamais d'erreur.

## 4. Réutilisation

Le fallback ne réimplémente **pas** de logique de scoring : il s'appuie sur
`recommendAnonymous` (Recommendation Core) pour rester cohérent avec la source unique.
