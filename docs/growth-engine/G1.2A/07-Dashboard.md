# G1.2A — 07 · Dashboard

> **Objet** : observabilité admin en **lecture seule**. Toutes les métriques dérivent des
> tables `growth_interest_*`. Aucune donnée sensible.

## 1. Vues (`InterestsDashboardService`)

| Méthode | Contenu | Phase 8 |
|---------|---------|---------|
| `overview()` | profils / scores / événements / utilisateurs segmentés | — |
| `topCategories()` | catégories les plus « intéressantes » (users, avg, total) | Top catégories |
| `topCities()` | villes | Top villes |
| `topSellers()` | vendeurs | Top vendeurs |
| `topBudgets()` | bandes de budget | Top budgets |
| `scoreDistribution()` | histogramme des scores 0→100 (tranches de 10) | Distribution des scores |
| `evolution(days)` | signaux par jour | Évolution intérêts |
| `heatmap()` | catégorie × région (dominante par utilisateur) | Heatmaps |
| `segmentsGenerated()` | segments `interest.*` (users) | Segments générés |
| `usersWithoutProfile()` | total users vs profils | Utilisateurs sans profil |
| `staleProfiles()` | profils obsolètes (> 30 j) | Profils obsolètes |
| `userProfile(userId)` | profil + scores d'un utilisateur | — |
| `full()` | vue agrégée en un appel | — |

## 2. Heatmap (catégorie × région)

Requête : pour chaque utilisateur, sa **catégorie dominante** et sa **région dominante**
(`DISTINCT ON ... ORDER BY score_0_100 DESC`), puis comptage des paires. Donne une carte
d'intensité prête à afficher (top 50 paires).

## 3. Accès & sécurité

Routes `GET /api/admin/growth/interests*` — `JwtAuthGuard + RolesGuard` (ADMIN/SUPER_ADMIN).
Lecture seule ; les seules mutations (recalculs) sont MFA + audit.

## 4. Données

Les vues renvoient des `key` (ids catégorie/ville/vendeur), des compteurs et des scores —
**pas de PII**. `userProfile` renvoie les scores d'un utilisateur (ids uniquement), destiné
à l'admin ou à l'utilisateur lui-même (`/api/me/interests`).
