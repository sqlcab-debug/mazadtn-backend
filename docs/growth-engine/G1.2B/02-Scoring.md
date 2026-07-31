# G1.2B — 02 · Scoring Engine

> **Objet** : score **0→100** par (utilisateur, lot), **reproductible**, à **poids
> configurables** (aucun poids codé en dur).

## 1. Modèle : somme linéaire pondérée

Pour chaque composant : `contribution = round(poids × valeur∈[0,1])`. Le score total = somme
des contributions, **capé à 100**. Transparent → directement explicable (cf. `03`).

## 2. Composants & poids par défaut (points MAX, configurables)

| Composant | Poids | Valeur ∈ [0,1] |
|-----------|-------|-----------------|
| `category` | 30 | intérêt catégorie (Interest Graph) / 100 |
| `price` | 15 | intérêt bande de prix / 100 |
| `seller` | 12 | intérêt vendeur / 100 |
| `segment` | 12 | 1 si spécialiste correspond, 0.4 si segments, 0.3 sinon |
| `popularity` | 10 | (bids×2 + vues/10) / norm |
| `region` | 8 | intérêt région / 100 |
| `recency` | 7 | e^(−age_lot / tauLot) |
| `activity` | 3 | high 1 / medium 0.6 / low 0.3 / dormant 0.1 |
| `sale_freshness` | 2 | e^(−age_vente / tauVente) |
| `availability` | 1 | active+ouvert 1 / upcoming 0.7 / sinon 0 |

Somme des poids ≈ 100. Tous lus depuis `growth_recommendation_weights` (seedée) via
`RecommendationWeightsService` (cache 5 s). Paramètres : `recency.tauDays=21`,
`saleFreshness.tauDays=30`, `popularity.norm=50`, `cache.ttlSeconds=900`,
`candidates.max=300`, `results.max=20`.

## 3. Sources (Phase 1, aucune nouvelle)

Interest Graph (catégorie/vendeur/région/prix), segments, catégories, historiques
(enchères/achats/alertes via l'Interest Graph), ville/région, budget, type de vente, lots
actifs, popularité (bid_count + view_count), récence (created_at / starts_at).

## 4. Candidats

Lots `status IN ('active','upcoming')` non clôturés (`ends_at` futur ou nul), triés par
récence, bornés à `candidates.max`. Contexte utilisateur préchargé depuis l'Interest Graph
(scores par dimension + niveau d'activité + segments).

## 5. Reproductibilité

Scoring **déterministe** : mêmes intérêts + mêmes lots + mêmes poids → **même score et même
explication**. Prouvé par `replay` (deux calculs forcés comparés). Testé unitairement.

## 6. Modèle de données (7 tables `growth_recommendation_*`)

| Table | Rôle |
|-------|------|
| `growth_recommendation_profiles` | méta/utilisateur (result_count, avg_score, compute_ms) |
| `growth_recommendation_scores` | score + **explication** par (user, lot) |
| `growth_recommendation_history` | historique des calculs (compute_ms, top_score) |
| `growth_recommendation_cache` | cache TTL (hits, expires_at) |
| `growth_recommendation_snapshots` | snapshots (replay) |
| `growth_recommendation_weights` | poids & paramètres **configurables** (seedés) |
| `growth_recommendation_audit` | audit append-only |

Toutes additives, `CREATE TABLE IF NOT EXISTS`, aucune FK dure, vides tant que OFF.

## 7. Extensibilité ML

`HeuristicScorer` est l'implémentation par défaut du contrat `RecommendationScorer`. Un
scorer ML futur implémente la même interface (score + explication) et remplace le binding
`RECOMMENDATION_SCORER` — l'API et les tables restent inchangées.
