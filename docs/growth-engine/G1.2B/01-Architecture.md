# G1.2B — 01 · Architecture (Recommendation Core)

> **Objet** : **seule source officielle** des recommandations. Répond « quels sont les
> meilleurs objets pour cet utilisateur ? » — **sans UI**, **sans notification**, **sans
> appel externe**, **sans dépendre d'un écran**. 100 % **SHADOW**, gaté OFF.

## 1. Position dans l'architecture

```
                       Interest Graph (G1.2A)   Segments (G0.3)   Catalogue (lots/sales)
                              │                       │                   │
                              └───────────── RecommendationService ───────┘
                                     │            │             │
                          UserContext (intérêts)  RECOMMENDATION_SCORER   Cache (TTL)
                                                  = HeuristicScorer         │
                                                  (explicable, pur)         │
                                     └──────── growth_recommendation_* (SHADOW) ───────┘
                                        scores · profiles · history · cache · snapshots · audit
```

- **Query-driven** (pas d'écouteur de bus) : calcul **à la demande** (endpoint) ou par
  recalcul admin, **jamais** sur le chemin métier → aucun ralentissement API.
- Consomme l'**Interest Graph** (source unique des intérêts), les **segments** et le
  **catalogue** (lecture seule). Aucune nouvelle source.
- Le métier n'importe **rien** de ce module → **découplage total**.

## 2. Objectif stratégique

Devient **la** source des recommandations : Smart Alerts, Homepage, CRM, SEO, IA, Product
Feed, Emails, Notifications consommeront **cette API**. Aucun autre moteur de recommandation
ne doit être développé.

## 3. Contrainte absolue respectée

| Exigence | Mise en œuvre |
|----------|---------------|
| Shadow uniquement | N'écrit que `growth_recommendation_*` ; aucune UI, aucune notif |
| Feature Flag | `growth.enabled` + `growth.recommendations.enabled` (OFF défaut) |
| Asynchrone | Hors chemin métier ; calcul à la demande + cache |
| Reproductible | Scoring déterministe (somme pondérée) ; `replay` le prouve |
| Explicable | Chaque item porte le détail de ses contributions |
| Auditable | `growth_recommendation_audit` + gouvernance |
| Sans IA générative / apprentissage opaque | Modèle linéaire transparent |
| Sans impact métier | Lecture seule du catalogue |

## 4. Extensibilité (exigence Enterprise)

Le scorer est fourni via le **token `RECOMMENDATION_SCORER`** (→ `HeuristicScorer` par
défaut). Un futur scorer **IA/ML** implémentera la **même interface**
(`RecommendationScorer.score(lot, ctx, params) → { score, explanation }`) et remplacera ce
binding **sans casser l'API ni les consommateurs**. Le contrat impose une **explication**
même pour un modèle ML.

## 5. Composants

| Composant | Rôle |
|-----------|------|
| `RecommendationService` | Orchestrateur : candidats → score → rang → cache → persistance |
| `HeuristicScorer` | Scorer par défaut (somme pondérée, explicable, pur) |
| `RecommendationWeightsService` | Poids & paramètres **configurables** |
| `RecommendationCacheService` | Cache TTL + invalidation + warm-up + snapshot |
| `RecommendationsDashboardService` | Agrégats admin (lecture seule) |

## 6. Feature flags (tout OFF par défaut)

`growth.enabled` + `growth.recommendations.enabled`. OFF → l'API retourne `{ disabled:true,
items:[] }`, aucun calcul.

## 7. Persistance (7 tables `growth_recommendation_*`)

`profiles, scores, history, cache, audit, weights, snapshots`. DDL idempotent au boot,
poids **seedés** (configurables). Détail : `02-Scoring.md`.
