# G2.0 — 04 · Interest Graph

`GrowthInterestsPanel` — onglet `growth-interests`. LECTURE SEULE.

## APIs
- `/admin/growth/interests` (dashboard full : overview, topCategories, topCities, topSellers, topBudgets, usersWithoutProfile)
- `/admin/growth/interests/heatmap`, `/interests/segments`, `/interests/stale`

## Contenu
- **5 KPI** : profils, scores, segmentés, sans profil, événements.
- **Tables Top** : catégories, villes, vendeurs, budgets (users + score moyen).
- **Segments générés** (`interest.*`) + **Heatmap catégorie × région**.
- Toutes les tables : recherche, tri, pagination, export CSV/Excel, états vides/erreur.

## Distribution / Évolution
Le score distribution et l'évolution temporelle sont exposés par le backend
(`/interests` → `scoreDistribution`, `/interests/evolution`) et peuvent être branchés sur un
graphe recharts dans un incrément visuel ultérieur ; les données brutes sont déjà consommées.
