# G2.0 — 02 · Executive Dashboard (Overview)

> Page d'accueil du Growth Control Center. Cartes KPI issues des APIs backend (aucun mock).

## 1. Panel

`GrowthOverviewPanel` (`onNavigate`) — onglet `growth-overview`.

## 2. Sources (parallélisées via `useGrowthMulti`)

| KPI | Endpoint | Champ |
|-----|----------|-------|
| Growth Health | `/admin/growth/health` | `status` |
| Events (shadow) | `/admin/growth/wiring/stats` | `wiring.processed` / `shadowEvents` |
| Profils d'intérêt | `/admin/growth/interests/stats` | `overview.profiles` |
| Recommandations | `/admin/growth/recommendations/stats` | `overview.scores` |
| Smart Alerts | `/admin/growth/alerts/stats` | `overview.total` |
| Pages SEO | `/admin/growth/seo` | `overview.pages` |
| Expériences | `/admin/growth/experiments/dashboard` | `overview.experiments` |
| Feature Flags | `/admin/growth/flags` | comptage ON/total |
| Outbox / Segments | `/admin/growth/wiring/stats` / interests | — |

## 3. Contenu

- **Grille de 10 KPI cards** (responsive 2/3/5 colonnes).
- **Accès rapide** aux 8 modules (navigation `onNavigate`).
- **État plateforme** : Redis, workers, growth.enabled, monitorOnly, externalCalls — avec
  rappel « tout OFF, shadow, aucune action publique ».

## 4. Comportement en prod (tout OFF)

Les moteurs étant OFF/shadow, la plupart des KPI affichent **0** ou un **état vide honnête**.
C'est le comportement attendu : le Control Center reflète l'état réel (inerte), sans inventer
de données.

## 5. UX

Loading skeleton par carte, rafraîchissement global, badge « SHADOW · READ-ONLY »,
dark/light. Aucune action de mutation.
