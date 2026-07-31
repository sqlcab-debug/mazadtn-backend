# G2.1 — 01 · Placement Engine

> **Objet** : SEULE couche autorisée à décider OÙ / QUOI / COMBIEN afficher. Le moteur ne
> connaît pas React. Le frontend demande « que dois-je afficher ici ? ».

## 1. Placements gérés (Phase 3)

`homepage.hero`, `homepage.recommended`, `homepage.trending`, `homepage.recent`,
`homepage.popular`, `sale.related`, `lot.related`, `search.recommended`,
`category.recommended`, `seller.recommended`.

Chaque placement (`growth_placements`, seedé) : **scope**, **content_type** (lots/sales),
**size**, **priority**, **feature_key** (contrôlé par FeatureDecision), **fallback**.

## 2. Résolution (`PlacementService.resolve(key, ctx)`)

```
1. def = placement (DB/défauts)                     → sinon disabled(unknown)
2. GATE  : growth.enabled + growth.placements.enabled → sinon disabled(platform_off)
3. RÈGLES de variation (dimension) → def effective   (BONUS)
4. FeatureDecision.decide(feature_key, ctx)          → si control → disabled(feature_*)
5. CONTENU : Recommendation Core (recommend/recommendAnonymous) selon content_type
6. FALLBACK si vide (catalogue/populaire/récent/reco froide)
7. persiste slots + history + audit (shadow)
→ { disabled, decision(shown|fallback|disabled), variant, type, size, source, items }
```

- **Déterministe & stable** via FeatureDecision (affectation stable, cf. G1.4A).
- **Shadow** : `disabled=true`/`items=[]` tant que OFF → aucun affichage.
- **Ne connaît pas React** : renvoie des `items` neutres (`{ itemType, id, score, reason }`).

## 3. Intégration

| Dépendance | Rôle |
|------------|------|
| `FeatureDecisionService` (G1.4A) | Décide si le placement est actif pour ce sujet (flag/expérience/audience/rollout) |
| `RecommendationService` (G1.2B) | Fournit le contenu (lots/ventes recommandés) |
| `PlacementFallbackService` | Repli catalogue quand pas de reco |
| Interest Graph (segments) | Contexte de variation + reco |

## 4. Objectif stratégique

`PlacementService` est **exporté**. Aucun écran/consommateur ne doit appeler le Recommendation
Core directement — **tout affichage passe par ce moteur**. Cela centralise la décision
d'affichage (où/quoi/combien/quel fallback/quel flag) en un seul endroit gouverné.

## 5. Bonus Enterprise — variation sans toucher le frontend

`growth_placement_rules` permet de faire varier un placement par **segment / langue /
appareil / campagne / expérience / saison** (override de size/content/feature/fallback). Le
frontend appelle toujours le même placement ; le moteur adapte selon le contexte.

## 6. Observabilité

`getStats()` → `{ resolved, shown, fallback, disabled, errors }`. Historique
(`growth_placement_history`) + slots (`growth_placement_slots`) + audit.
