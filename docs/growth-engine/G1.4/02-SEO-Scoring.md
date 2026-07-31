# G1.4 — 02 · SEO Scoring

> **Objet** : SEO Score **0→100** par page/entité, **explicable**, **reproductible**, à
> **poids configurables** (aucun hard-code).

## 1. Modèle

`contribution = round(poids × valeur∈[0,1])`. Score total = somme, **capé à 100**, avec le
détail des contributions. Aucune IA, aucun apprentissage.

## 2. Composants & poids par défaut (configurables)

| Composant | Poids | Valeur ∈ [0,1] |
|-----------|-------|-----------------|
| `popularity` | 22 | (enchères×2 + vues/10) / norm |
| `interest` | 18 | utilisateurs intéressés (Interest Graph) / norm |
| `volume` | 15 | lots actifs / norm |
| `visits` | 12 | vues / norm |
| `bids` | 12 | enchères / norm |
| `freshness` | 10 | e^(−age / tau) |
| `performance` | 6 | conversions (paiements) : 1 sinon 0.3 |
| `completeness` | 5 | complétude SEO (meta + jsonld) |

Poids + paramètres (`popularity.norm`, `volume.norm`, `interest.norm`, `freshness.tauDays`)
dans `growth_seo_weights` (seedée), lus via `SeoWeightsService` (cache 5 s). Modifiables sans
redéploiement.

## 3. Sources (Phase 3, aucune nouvelle)

Popularité (bid_count + view_count), Interest Graph, visites, enchères, fraîcheur, catégorie,
ville, vendeur, volume de lots, performance (paiements). Agrégées par **requêtes GROUP BY**
bornées (efficace : quelques requêtes, pas une par entité).

## 4. Reproductibilité

Scoring **déterministe** : mêmes agrégats + mêmes poids → **même score et même explication**.
Prouvé par `replay` (deux calculs comparés). Testé unitairement.

## 5. Explicabilité

Chaque page porte son explication `[{ component, points, detail }]` triée par points
décroissants (ex. `popularity +22 (100 enchères, 500 vues)`), stockée dans
`growth_seo_scores.explanation` et exposée au dashboard.

## 6. Complétude → boucle vertueuse

La complétude (méta + JSON-LD valides) **contribue** au score : une page bien préparée marque
plus, ce qui priorise naturellement les pages publiables (`ready`).
