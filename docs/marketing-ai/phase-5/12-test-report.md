# Phase 5 — 12 · Test Report

Environnement : backend NestJS (TS), PostgreSQL 16 (Docker WSL), Chromium (Playwright, Windows). Exécution réelle.

## Backend build
- `tsc -p tsconfig.build.json` → **exit 0**. Aucune erreur dans `src/modules/temporal-collection/**`.

## Backend unit (jest) — temporal 27/27 ; total Phase 4+5+Decision 126/126
- `as-of.spec` (§57) : AS-OF −3h=10 / −1h=25 / avant=null / après=35.
- `delta-quality.spec` (§59/§60/§17/§18) : delta 15 ; régression 100→90 → INCONSISTENT + delta null ; favoris baisse OK ; PARTIAL/STALE/COMPLETE.
- `window-velocity.spec` (§14/§15) : viewsLast24h dérivé ; fenêtre non couverte → null ; vélocité = delta/heures.
- `core-misc.spec` (§7/§11/§10/§21/§32/§37) : checkpoints J-7/J-3/J-1/H-3 ; bucket idempotent ; debounce (100 events → 1 due) ; privacy (email/visitorId rejetés) ; backfill (lotViews NOT_RECONSTRUCTIBLE) ; status jamais SUFFICIENT à faible volume.

Régression : `ml-readiness` + `decision-engine` toujours verts (0 régression).

## HTTP E2E réel (`reports/phase5-http-e2e.ts`, PG WSL) — `GATE_PHASE5_HTTP_E2E_PASS`
- **DDL idempotence** 2× (9 statements, 0 erreur).
- A capture NOW + idempotence (2ᵉ même bucket ignorée).
- B AS-OF strict (−3h=10, −1h=25).
- C régression compteur → `INCONSISTENT`.
- D feature/outcome séparés (outcome en table dédiée, snapshot sans label futur).
- E backdating (`capturedAt`/`date`) → **400**.
- F **PII = 0** (scan des colonnes du snapshot).
- G status = `COLLECTING` (snapshots > 0).
- H **readiness reste NOT_READY** (§37) : `NO_TEMPORAL_HISTORY` levé, `INSUFFICIENT_SAMPLES` maintenu → **aucune readiness artificielle**.
- RBAC buyer → **403**.

## DDL idempotence (psql `ON_ERROR_STOP=1`, double-apply)
Pass 1 : objets créés. Pass 2 : **10 `already exists, skipping`, 0 ERROR**.

## Frontend
- Build admin (`VITE_APP_MODE=admin`) → **exit 0** (11,6 s).
- Unit `node --test mlReadinessClient.test.mjs` → **7/7 PASS** (labels temporels, progress sans division par zéro, capture = NOW sans backdating).
- Playwright (`e2e-ml`, interception réseau totale) → **PASS** (6 checks) : NOT_READY affiché, matrice 5 cas, verdict, **Temporal Data Collection** (COLLECTING, coverage, requirements, quality), **capture NOW → snapshots +1**, aucun bouton d'activation, **0 appel externe**.

## Acceptance (§78-§85)
A capture/AS-OF/delta ✅ · B outcome sans label futur ✅ · C backdating bloqué ✅ · D debounce (unit) ✅ · E régression compteur ✅ · F readiness reste NOT_READY ✅ · G idempotence bucket ✅ · H manual capture NOW ✅.

## Safety (§72)
External AI **0** · Meta **0** · Google Ads **0** · TikTok **0** · LinkedIn **0** · Campaign publications **0** · Spend **0 TND** · Synthetic history **0**. Grep PII/appels externes sur `temporal-collection/**` → propre.
