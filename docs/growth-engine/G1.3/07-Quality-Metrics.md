# G1.3 — 07 · Quality Metrics

> **Objet** : mesurer la **pertinence** shadow des recommandations. Calculées et persistées
> dans `growth_recommendation_quality_metrics`.

## 1. Métriques (Phase 9)

| Métrique | Définition |
|----------|------------|
| `average_score` | score moyen des recommandations (`growth_recommendation_scores`) |
| `fallback_rate` | part des utilisateurs recommandés **sans** profil d'intérêt |
| `empty_recommendation_rate` | part des profils reco avec `result_count = 0` |
| `profile_coverage` | utilisateurs avec Interest Graph / total utilisateurs |
| `alert_match_enriched_rate` | décisions `alert_enriched` / décisions `smart_alert` |
| `top_category_alignment` | part des expositions dont la catégorie du lot = top catégorie d'intérêt |
| `cache_hit_ratio` | `SUM(hits) / (SUM(hits) + entrées)` du cache reco |
| `explanation_completeness` | part des scores avec explication non vide |

## 2. Calcul

`QualityMetricsService.compute()` exécute une requête bornée par métrique (chacune en
try/catch → repli 0), arrondit, puis **persiste** une ligne par métrique
(`metric_key, value, window='all'`). Retourne l'objet complet.

## 3. Persistance & lecture

- Écriture : `growth_recommendation_quality_metrics` (append, horodaté).
- Lecture : `latest()` → dernière valeur par métrique (dashboard `activation/quality`).
- Recalcul admin : `POST .../activation/quality/recompute` (MFA + audit).

## 4. Interprétation (aide au go/no-go avant affichage réel)

- `profile_coverage` élevé + `fallback_rate` bas → le personnalisé domine (bon signal).
- `average_score` correct + `explanation_completeness` = 1 → recommandations riches et
  justifiées.
- `alert_match_enriched_rate` → proportion d'alertes que la reco aurait aussi mises en avant.
- `top_category_alignment` élevé → cohérence entre intérêts et recommandations.

Ces métriques constituent la **preuve de pertinence** exigée avant toute exposition réelle
frontend (cf. `11-Rapport-Final.md`, prérequis).

## 5. Robustesse

Aucune requête ne bloque : un échec → 0. Aucune PII : uniquement des ratios et moyennes.
