# G2.3 — 01 · Pipeline Validation (Phase 4)

**Service** : `PipelineValidationService` · **Endpoint** : `GET /api/admin/growth/readiness/pipeline`

---

## 1. Objet

Exercer **chaque étape** de la chaîne Growth de bout en bout, avec un contexte **anonyme**
(sujet vide `{}`, aucune écriture métier), et mesurer **latence + succès** par étape. Le service
**ne lève jamais** : toute étape en erreur est capturée (`ok:false`, `error`) sans casser les
autres.

## 2. Les 8 étapes

| # | Étape (`stage`) | Ce qui est probé | Source |
|---|-----------------|------------------|--------|
| 1 | `config_gate` | `growth.enabled` + `growth.placements.enabled` | `GrowthConfigService` |
| 2 | `feature_decision` | `decide('homepage_recommended', {})` → variant/reason | `FeatureDecisionService` |
| 3 | `placement_engine` | `resolve('homepage.recommended', {})` → disabled/decision/items | `PlacementService` |
| 4 | `recommendation_core` | `recommendAnonymous(LOTS)` → items/disabled | `RecommendationService` |
| 5 | `interest_graph` | `COUNT(*) growth_interest_scores` | table |
| 6 | `fallback_catalog` | `COUNT(*)` lots actifs/à venir (non supprimés) | table `lots` |
| 7 | `telemetry` | `COUNT(*) growth_placement_telemetry` | table |
| 8 | `dashboard` | `COUNT(*) growth_placement_history` | table |

## 3. Contrat de mesure

Chaque étape renvoie :
```json
{ "stage": "placement_engine", "ok": true, "latencyMs": 3, "detail": "disabled=true decision=disabled items=0" }
```
Agrégat :
```json
{ "stages": [...], "totalMs": 42, "maxMs": 12, "allOk": true, "stagesCount": 8 }
```

- `latencyMs` = `Date.now()` avant/après (temps de calcul/compute réel de l'étape).
- `maxMs` = étape la plus lente ; `totalMs` = somme (borne haute séquentielle).
- `allOk` = toutes les étapes en succès.

## 4. Comportement en shadow (flags OFF)

Avec `growth.enabled = OFF`, l'étape 2 renvoie `reason=growth_off` et l'étape 3
`disabled=true / items=[]` — **c'est le résultat attendu et sain** : le pipeline est
fonctionnel, il *décide correctement de ne rien exposer*. `allOk` reste `true` (une décision
« ne rien montrer » n'est pas une erreur).

## 5. Sûreté

- **Lecture seule** : aucune écriture métier, contexte anonyme, aucune persistance d'affectation
  déclenchée côté public.
- **Non destructif** : uniquement des `SELECT COUNT(*)` + des appels de décision purs.
- **Isolé** : n'affecte aucun utilisateur (probe interne, endpoint admin gardé JWT+RBAC).

## 6. Lecture dans le Dashboard

Table « Validation du pipeline » : Étape · Statut (OK/KO) · Latence (ms) · Détail. Badge global
`PIPELINE OK` / `PIPELINE KO` selon `allOk`.
