# Phase 4 — 02 · Dataset Readiness

Code : `dataset-readiness.ts`, `ml-readiness-score.ts`, `ml-readiness.service.ts`.

## Audit reproductible (§4/§5)
`MLReadinessService.assessProductionReadiness()` mesure, en LECTURE SEULE et sur agrégats :
sample count (lots clos), positive/negative labels (`LOT_GETS_BIDDER`), history days, missingness par feature, attribution coverage, feature/label coverage, schema consistency, freshness.

## Seuils (DATA_MINIMUMS) — JUSTIFIÉS, non choisis pour forcer PASS (§12)
| Seuil | Valeur | Justification |
|---|---|---|
| minSamples | 500 | ≈ 10 événements/feature pour ~10 features (anti-surapprentissage) |
| minPositiveLabels | 100 | plancher pour estimer une classe minoritaire |
| minNegativeLabels | 100 | idem classe majoritaire |
| minHistoryDays | 180 | ≥ 2 trimestres → split temporel non trivial + saisonnalité |
| maxMissingness | 0.30 | au-delà, l'imputation domine le signal |
| minAttributionCoverage | 0.40 | sous 40 %, features canal/tracking non fiables |

## ML Readiness Score (0–100, 9 dimensions pondérées) (§66)
dataVolume 20 · labelQuality 15 · featureCoverage 12 · temporalCoverage 12 · attributionQuality 10 · leakageSafety 10 · classBalance 8 · operationalSafety 8 · businessValue 5. Déterministe. `status` = READY ≥75 / PARTIAL ≥45 / NOT_READY, forcé NOT_READY si blocage dur.

## Blocages possibles (§69)
`INSUFFICIENT_SAMPLES`, `INSUFFICIENT_POSITIVE_LABELS`, `INSUFFICIENT_NEGATIVE_LABELS`, `INSUFFICIENT_HISTORY`, `FEATURE_MISSINGNESS_HIGH`, `SCHEMA_INCONSISTENT`, `TEMPORAL_LEAKAGE`, **`NO_TEMPORAL_HISTORY`**.

## Résultat sur données réelles (E2E, échantillon prod-like)
`productionMlReadiness = NOT_READY`, score bas (~25/100), blockers incluant `NO_TEMPORAL_HISTORY` + `INSUFFICIENT_SAMPLES`. **NOT_READY est le résultat honnête** — aucune donnée synthétique, aucune duplication de lignes, aucun abaissement de seuil (§14/§118).
