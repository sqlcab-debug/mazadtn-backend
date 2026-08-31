# Phase 4 — 12 · Test Report

Environnement : backend NestJS (TS), PostgreSQL 16 (Docker WSL), Chromium (Playwright, côté Windows). Exécution réelle.

## Backend build
- `tsc -p tsconfig.build.json` → **exit 0** (production build vert).
- `tsc --noEmit -p tsconfig.json` → **0 erreur dans `src/modules/ml-readiness/**`** (erreurs résiduelles = harnesses `reports/*` et specs d'autres domaines, pré-existantes).

## Backend unit (jest) — 58/58 PASS (11 suites)
- `feature-registry.spec` (§86) : unknown/PII/FUTURE rejetés ; FeatureSets valides.
- `leakage-guard.spec` (§84) : FUTURE / TEMPORAL / LABEL_NOT_FUTURE / PII détectés.
- `temporal-split.spec` (§85) : train<val<test, 0 entity leakage.
- `dataset-builder.spec` (§87) : même hash / hash indépendant de l'ordre / +1 ligne → hash différent / fuite → `DatasetLeakageError`.
- `metrics.spec` : ROC-AUC/PR-AUC/Precision@K/Brier, division par zéro gérée, threshold ≠ 0.5 forcé.
- `dataset-readiness.spec` (§83) : vide/petit/labels manquants/missingness/attribution/historique/bon dataset.
- `ml-readiness-score.spec` : 9 dimensions, déterministe, riche→READY, pauvre→NOT_READY, fuite→blocking.
- `logistic-model.spec` (§89) : entraînement déterministe, signal appris, erreur si non entraîné.
- `backtest.spec` (§88/§98/§99) : Acceptance A (INSUFFICIENT), B (fuite→NOT_RUN), D (baseline évaluée), F (KEEP_RULE_ENGINE), G (ML_SHADOW_CANDIDATE), déterminisme.
- `use-case-assessment.spec` : 5 cas, BUDGET/CHANNEL NOT_READY, aucun activable.
- `temporal-snapshot.spec` : label depuis le futur, aucune feature future/PII, AS-OF T, phaseCode.

Régression : `decision-engine` **41/41 PASS** (aucune régression).

## HTTP E2E réel (`reports/phase4-http-e2e.ts`, PG WSL) — PASS
Controller + RBAC + Service + DB. `GATE6_HTTP_E2E_PASS` :
- **DDL idempotence** : 9 statements appliqués **2×** sans erreur.
- A readiness → `NOT_READY` (blockers `NO_TEMPORAL_HISTORY` + `INSUFFICIENT_SAMPLES`, score 25/100).
- B recompute → `dataset_run` persisté (`NOT_READY`, +6/-6).
- C use-cases (5) — BUDGET/CHANNEL NOT_READY, 0 activable.
- D registry exposé (features interdites marquées `usable=false`).
- E backtest training OFF → **403** (gated).
- F backtest training ON → **NOT_RUN / INSUFFICIENT_DATA** (`NO_TEMPORAL_HISTORY`), évaluation persistée.
- G comparison exposée.
- H **RBAC buyer → 403** (§91).
- I `/enable-production` → **404 (ABSENT)** (§74).

## DDL idempotence (psql `ON_ERROR_STOP=1`, double-apply) — PASS
Pass 1 : 9 objets créés. Pass 2 : **10 `already exists, skipping`, 0 ERROR**.

## Frontend
- Build admin (`VITE_APP_MODE=admin npm run build`) → **exit 0** (12,5 s ; bundle Admin inclut MLReadinessPanel).
- Unit `node --test mlReadinessClient.test.mjs` → **5/5 PASS** (N/A conservé, aucun endpoint enable).
- Playwright (Chromium, interception réseau totale) → **PASS** (4 checks) : NOT_READY affiché (pas « ML ERROR »), blockers, matrice 5 cas (BUDGET/CHANNEL NOT_READY), verdict lisible, **aucun bouton d'activation**, **0 appel externe**.

## Safety (§114) — vérifié
External AI calls **0** · Meta **0** · Google Ads **0** · TikTok **0** · LinkedIn **0** · Campaign publications **0** · Advertising spend **0 TND** · Automatic campaign changes **0**. Grep PII/appels externes sur `ml-readiness/**` → propre.

## Séparation obligatoire (§97/§117)
- **FIXTURE PIPELINE READY** : le pipeline (dataset/split/backtest/modèle) fonctionne sur fixtures.
- **PRODUCTION DATA READY** : **NON** — `NOT_READY` (`NO_TEMPORAL_HISTORY` + volume/labels/historique insuffisants).

## Non exécuté (honnête)
- Suite jest e2e générique backend (domaines hors Phase 4) : non exécutée (contraintes env, non bloquant).
- Audit données PROD réelles : NOT RUN (pas d'extraction PII prod ; §102). L'audit readiness a tourné sur schéma de test prod-like + logique identique.
