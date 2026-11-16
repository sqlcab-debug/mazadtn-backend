# Phase 5C — 14 · PROD Rollout Runbook (§55) — NON EXÉCUTÉ

**PROD JAMAIS touchée.** Rollout progressif à suivre **uniquement après** : (1) PREPROD managé créé, (2) soak temps-réel ≥ 6 h PASS, (3) autorisation explicite. Aujourd'hui **bloqué** par `MANAGED_PREPROD_NOT_AVAILABLE`.

## Rollout progressif
- **STEP 1** — Deploy code (backend+admin) avec flags temporels **OFF**.
- **STEP 2** — Backup/snapshot RDS PROD (obligatoire), puis appliquer DDL additive/idempotente (0 erreur attendu).
- **STEP 3** — Manual capture contrôlée (1 lot) → DB assertions (captured_at/versions/quality, **0 PII**, séparation feature/outcome).
- **STEP 4** — Enable collector core (`enabled=true`, scheduler/eventDriven OFF).
- **STEP 5** — Enable scheduler (`scheduler=true`).
- **STEP 6** — Observer les **3 premiers cycles** (cadence réelle) : duplicate audit=0, latence, failure rate.
- **STEP 7** — Observer **24 h** : drift scheduler, quality distribution, coverage, croissance DB.
- **STEP 8** — Review DB/storage/errors vs seuils (doc 13).
- **STEP 9** — Continuer la collecte. **ML reste OFF** ; Decision Engine inchangé.
- **event-driven** : activé **plus tard**, après observation (§54/§72). **backfill** reste OFF.

## Kill-switch (§48/§70)
`growth.temporalCollection.enabled=false` → arrêt immédiat (no-op), snapshots conservés, métier intact. Aucun rollback applicatif obligatoire.

## Kill criteria
Voir doc 13 (§56).
