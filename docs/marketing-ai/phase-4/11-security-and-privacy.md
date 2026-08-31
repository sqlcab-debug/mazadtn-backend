# Phase 4 — 11 · Security & Privacy

## No PII (§6/§27) — prouvé
Features ML interdites : email, phone, name, address, IP, visitorId brut, sessionId brut, RIB, identifiants de paiement, MFA, tokens, PII de documents légaux. Le registre marque ces features `piiRisk=true` / `usable=false` ; `validateFeatureSet`/`leakage-guard` les rejettent.
- Le seul champ personnel touché est `bidder_user_id`, **uniquement** en `COUNT(DISTINCT …)` (agrégat) — jamais stocké, jamais en feature.
- Grep de vérification : aucune écriture d'email/tél/nom/adresse/IP/RIB/token dans le code ML ni dans le DDL.

## No external calls (§77/§114) — prouvé
Aucun `fetch`/`axios`/URL http(s) dans `src/modules/ml-readiness/**`. Meta/Google/TikTok/LinkedIn = 0. Aucune publication, aucune dépense. Playwright : interception réseau totale → 0 appel externe.

## RBAC (§77/§91)
`MLReadinessController` : `@UseGuards(JwtAuthGuard, RolesGuard)` + `@Roles(ADMIN, SUPER_ADMIN)`. E2E : public → 401 (guard), buyer → 403, admin → 2xx.

## Aucune action métier possible
Aucune méthode ML n'appelle approve/schedule/publish/pause/resume/setBudget/spend. `autoExecution` reste OFF (héritage GATE 5). L'entraînement est gated (`growth.ml.training.enabled`, OFF) et **offline** ; l'inférence est gated (OFF) et **shadow only**.

## Base de données (§80/§81/§82)
5 tables ADDITIVES de **métadonnées** (`growth_ml_dataset_run`, `growth_ml_model`, `growth_ml_evaluation`, `growth_ml_shadow_prediction`, `growth_ml_audit`) — pas de copie des données analytiques. `CREATE … IF NOT EXISTS`, idempotent, sans FK dure, aucune PII. Prouvé : double-apply psql `ON_ERROR_STOP=1` → 0 ERROR.

## Audit / Observabilité (§78/§79)
Actions tracées (`growth_ml_audit`) : `ml_readiness_computed`, `backtest_completed`, … + `emitGrowth('ml.*')`. Métriques admin : dataset_rows, missingness, readiness_score, evaluations.
