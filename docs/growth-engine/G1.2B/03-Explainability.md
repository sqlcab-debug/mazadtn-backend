# G1.2B — 03 · Explainability

> **Objet** : chaque recommandation explique **pourquoi** elle est proposée. Pas de boîte
> noire — le score EST la somme de ses justifications.

## 1. Format d'explication

Chaque item porte `explanation: ExplanationItem[]` avec, par composant contributeur :
`{ component, label, points, detail }`. Les postes sont triés par points décroissants.
La **somme des points = score** (capé à 100).

## 2. Exemple

```
Lot L1 — 82 %
  • Catégorie préférée      +30   (intérêt catégorie 100/100)
  • Budget compatible       +15   (budget 5k-20k)
  • Segment utilisateur     +12   (segment interest.specialist_auto)
  • Popularité              +10   (18 enchères, 240 vues)
  • Même vendeur            +9    (vendeur suivi)
  • Lot récent              +6    (mis en ligne il y a 3 j)
```

Chaque `label` est lisible (`COMPONENT_LABELS`), chaque `detail` donne le « pourquoi »
concret (score d'intérêt, bande de budget, nombre d'enchères, ancienneté…).

## 3. Propriétés

- **Déterministe** : mêmes entrées → même explication (testé).
- **Transparente** : aucune contribution cachée ; un composant à 0 pt n'est pas listé.
- **Actionnable** : un admin comprend et peut **ajuster les poids** (table configurable)
  pour changer le comportement, puis observer l'effet (dashboard `explanations`).

## 4. Moteur d'explication

L'explication est produite **par le scorer lui-même** (`HeuristicScorer.score`) : il n'y a
pas de post-hoc opaque. Le contrat `RecommendationScorer` **impose** de retourner une
explication — un futur scorer ML devra donc, lui aussi, justifier ses scores (préservation
de l'explicabilité à travers les stratégies).

## 5. Exposition

- Utilisateur : `GET /api/me/recommendations` → chaque item inclut son explication.
- Admin : `GET /api/admin/growth/recommendations/explanations` → échantillon des meilleures
  explications ; persistées dans `growth_recommendation_scores.explanation` (JSONB).
