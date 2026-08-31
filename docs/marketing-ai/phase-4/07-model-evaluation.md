# Phase 4 — 07 · Model Evaluation

Code : `model/logistic-model.ts`, `backtest.ts`, `drift.ts` (+ specs).

## Politique modèle (§24/§25/§49)
Modèle simple UNIQUEMENT : **régression logistique** pure TypeScript. Pas de deep learning, pas de stack Python (TS suffit pour l'audit). Si un ML offline lourd devenait justifié → isolé dans `tools/ml/`, jamais dans le backend NestJS. Petit dataset → préférer le Rule Engine.

## Déterminisme / reproductibilité (§37)
`LogisticModel` : init des poids à **zéro** (aucun aléa/seed), standardisation train-only, itérations/LR/L2 fixés (`DEFAULT_LOGISTIC_CONFIG`). `train(X,y,{trainedAtIso,datasetFingerprint})`. Mêmes données → mêmes poids → mêmes prédictions (testé). Entraînement **offline uniquement** (jamais dans une requête HTTP, §39).

## Seuil d'amélioration (§42) — défini AVANT (pas de cherry-picking, §41)
`DEFAULT_BACKTEST_CONFIG` : métrique primaire = **Precision@K (K=10)**, gain minimal = **+0.05**. En deçà → `KEEP_RULE_ENGINE` (le ML peut perdre, résultat valide §43).

## Explicabilité / calibration (§44/§46)
`featureImportance()` = |poids standardisés|. Brier score pour la calibration. On ne confond jamais `model probability` et `Decision Confidence` GATE 5 (§45).

## Résultats de backtest (fixtures — pipeline, PAS données prod §97)
| Acceptance | Fixture | Verdict attendu | Obtenu |
|---|---|---|---|
| A | 50 lignes | INSUFFICIENT_DATA | ✅ |
| B | fuite `finalBid` | NOT_RUN (dataset rejeté) | ✅ |
| F | signal capté par les règles | KEEP_RULE_ENGINE | ✅ |
| G | signal `favorites`/prior (règles aveugles) | ML_SHADOW_CANDIDATE | ✅ |

## Drift (§51/§52)
`computeDrift()` : delta moyennes features, delta taux de label, delta mix catégories (offline, déterministe).

## Registre modèle (§38)
Table `growth_ml_model` (metadata : name, version, featureVersion, datasetFingerprint, trainingConfig, metrics, status ∈ CANDIDATE/REJECTED/SHADOW). Pas de MLflow.

**Sur données réelles MazadTN : backtest = NOT_RUN** (`NO_TEMPORAL_HISTORY`). Le pipeline est prouvé sur fixtures uniquement.
