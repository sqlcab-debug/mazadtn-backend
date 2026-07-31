# G1.4A — 07 · Dashboard

> **Objet** : observabilité admin en **lecture seule**. Dérive des tables
> `growth_experiment(s)_*`. Aucune PII.

## 1. Vues (`ExperimentsDashboardService`)

| Méthode | Contenu | Phase 8 |
|---------|---------|---------|
| `overview()` | expériences par statut + totaux + guard rails déclenchés | Expériences |
| `distribution()` | répartition par variante (par expérience) | Répartition |
| `metrics()` | dernières métriques | Métriques |
| `guardrails()` | garde-fous + déclenchements | Guard Rails |
| `rollbacks()` | historique des rollbacks | Rollback |
| `history()` | transitions d'état | Historique |
| `full()` | vue agrégée | — |

Le détail d'une expérience (variantes, audiences, guard rails) : `GET .../:id` ; les
résultats : `GET .../:id/results`.

## 2. Endpoints (ADMIN/SUPER_ADMIN)

- `GET /api/admin/growth/experiments` — liste.
- `GET /api/admin/growth/experiments/dashboard` — vue agrégée.
- `GET /api/admin/growth/experiments/:id` — détail (variantes/audiences/guardrails).
- `GET /api/admin/growth/experiments/:id/results` — métriques + répartition.

## 3. Correspondance Phase 8

Expériences ✓ · Variantes ✓ (détail `:id`) · Audiences ✓ (détail `:id`) · Répartition ✓ ·
Métriques ✓ · Guard Rails ✓ · Rollback ✓ · Historique ✓.

## 4. Sécurité & données

`JwtAuthGuard + RolesGuard` (ADMIN/SUPER_ADMIN). Les vues renvoient des `key`/compteurs/
scores — **jamais** de PII (`subject_key` est un identifiant, non une donnée personnelle).
