# G1.2B — 06 · Dashboard

> **Objet** : observabilité admin en **lecture seule**. Toutes les métriques dérivent des
> tables `growth_recommendation_*`. Aucune donnée sensible.

## 1. Vues (`RecommendationsDashboardService`)

| Méthode | Contenu | Phase 7 |
|---------|---------|---------|
| `overview()` | profils / scores / entrées de cache fraîches | — |
| `topRecommendations()` | scores les plus élevés (+ explication) | Top recommandations |
| `scoreDistribution()` | histogramme des scores (tranches de 10) | Distribution scores |
| `topCategories()` | catégories les plus recommandées | Top catégories |
| `topSellers()` | vendeurs les plus recommandés | Top vendeurs |
| `heatmap()` | catégorie × région des lots recommandés | Heatmaps |
| `computeTime()` | temps de calcul (avg/max/échantillons) | Temps calcul |
| `cacheHitRatio()` | hits / entrées / fraîches | Cache hit ratio |
| `emptyProfiles()` | profils sans recommandation | Profils vides |
| `explanations()` | échantillon d'explications | Explications |
| `full()` | vue agrégée en un appel | — |

## 2. Temps de calcul & cache

- `compute_ms` est enregistré à chaque calcul (`growth_recommendation_history` +
  `growth_recommendation_profiles.last_compute_ms`). Le dashboard expose avg/max.
- Le **cache hit ratio** est disponible en mémoire (session) et persisté (somme des `hits`).

## 3. Accès & sécurité

Routes `GET /api/admin/growth/recommendations*` — `JwtAuthGuard + RolesGuard`
(ADMIN/SUPER_ADMIN). Lecture seule ; recalcul/replay = MFA + audit.

## 4. Données

Les vues renvoient des `key`/`id` (catégorie/vendeur/région), des scores et des explications
(composants + points) — **pas de PII**. `user/:userId` et `/me/...` renvoient les
recommandations d'un utilisateur (ids de lots + scores + explications).
