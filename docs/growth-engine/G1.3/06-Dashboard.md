# G1.3 — 06 · Dashboard admin

> **Objet** : observabilité shadow en **lecture seule**. Dérive de
> `growth_recommendation_exposures/decisions/feedback/quality_metrics`. Aucune PII.

## 1. Endpoints (ADMIN/SUPER_ADMIN)

| Méthode | Route | Contenu |
|---------|-------|---------|
| GET | `/api/admin/growth/recommendations/activation/overview` | compteurs + consommateurs + users sans profil |
| GET | `/api/admin/growth/recommendations/activation/exposures` | expositions récentes |
| GET | `/api/admin/growth/recommendations/activation/decisions` | décisions récentes |
| GET | `/api/admin/growth/recommendations/activation/feedback` | feedback agrégé par type |
| GET | `/api/admin/growth/recommendations/activation/quality` | dernières métriques qualité |
| GET | `/api/admin/growth/recommendations/activation/score-distribution` | distribution des scores exposés |
| GET | `/api/admin/growth/recommendations/activation/alerts-enriched` | alertes enrichies shadow |
| GET | `/api/admin/growth/recommendations/homepage-shadow/stats` | stats du consommateur Homepage |
| POST | `/api/admin/growth/recommendations/activation/quality/recompute` | **MFA** — recalcul des métriques + audit |

## 2. Indicateurs affichés (Phase 8)

- **recommandations calculées** (exposures/decisions), **contextes** (smart_alert/homepage_*),
- **top scores** / **low scores**, **distribution des scores**,
- **fallback rate** (proxy : users sans profil), **users sans profil**,
- **taux de feedback shadow** (feedback agrégé), **alertes enrichies shadow**
  (`alertEnrichedRate`).

## 3. Cohabitation avec le dashboard Core (G1.2B)

Les deux contrôleurs partagent le préfixe `admin/growth/recommendations` mais des **chemins
distincts** (`activation/*`, `homepage-shadow/stats` vs `stats`, `top`, `user/:id`…) — aucune
collision.

## 4. Sécurité & données

`JwtAuthGuard + RolesGuard` (lecture) ; recompute qualité `+ MFA + audit`. Les vues renvoient
des `key`/`id` + scores + libellés de décision — **jamais** de PII.
