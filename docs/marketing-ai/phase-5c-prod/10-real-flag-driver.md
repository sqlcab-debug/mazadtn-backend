# Phase 5C-PROD — 10 · Real Flag Driver

## Source de vérité (§3) — FACTUEL
- `TEMPORAL_COLLECTOR_FLAG_SOURCE` = `app_settings` (clé `growth.temporalCollection.enabled`), via `SettingsService`.
- `TEMPORAL_SCHEDULER_FLAG_SOURCE` = `app_settings` (clé `growth.temporalCollection.scheduler.enabled`).
- Écriture runtime : **`POST /api/admin/growth/flags {key,value}`** (`GrowthAdminController`) → `settings.set` + `config.invalidate()`.
- Lecture : **`GET /api/admin/growth/flags`** (snapshot) — étendu ce sprint pour inclure les flags temporal/ML (read-after-write).

## Mutabilité runtime (§4)
**OUI, sans redeploy.** Bascule via `app_settings` + cache court (`GrowthConfigService` TTL ~5s). Le kill-switch est donc **rapide** (pas de redeploy ECS). (Un redeploy n'est requis que pour un changement de code, pas pour un flag.)

## Driver (§5/§7) — `scripts/phase5c-prod/lib/flag-driver.cjs` → `RealFlagDriver`
Réutilise l'API admin existante (EXTEND). HTTP injectable (tests mock, §17). Méthodes : `getTemporalCollectorState/getTemporalSchedulerState`, `enable/disableTemporalCollector`, `enable/disableTemporalScheduler`, `verifyTemporalState`, `setFlag`, `killSwitch`, `getFlags`.

## Sécurité
- **Auth (§6)** : `Authorization: Bearer` via `tokenProvider()` = env `PHASE5C_ADMIN_TOKEN` (runtime). **Aucun secret en repo.** Token absent → refus, 0 mutation.
- **RBAC/MFA (§31)** : l'endpoint `POST /admin/growth/flags` est `@Roles(ADMIN,SUPER_ADMIN)` + **`MfaEnforcementGuard`** — inchangé. Non public.
- **Read-after-write (§10)** : après chaque écriture, relecture de l'état effectif ; `200` seul ne vaut PAS preuve → mismatch = **FAIL**.
- **Timeout (§11)** : AbortController par appel. **Retries bornés (§12)** : uniquement sur désactivation (idempotente).
- **UNKNOWN (§13/§25)** : lecture impossible → `UNKNOWN` (jamais OFF/ON supposé).
- **Kill order (§14)** : scheduler OFF → vérif → collector OFF → vérif ; **idempotent (§38)**.
- **Refus dur (§8/§30)** : activer `ml/*`, `eventDriven`, `backfill`, `campaigns.externalExecution` → exception, jamais transmis à l'API.

## Sélection du driver (§17/§18)
Dry-run / status → **Mock/DryRun**. `--execute` (verrouillé : `--environment prod` + `--confirm MAZADTN-PHASE5C-PROD` + `PHASE5C_ALLOW_EXECUTE=1`) → RealFlagDriver. **Non exercé contre la PROD dans ce sprint.**

## Preuves (local, mock HTTP)
Tests `real-flag-driver.test.cjs` (10) : read state, enable order, kill order, idempotence, UNKNOWN, partial-failure+retry (pas de faux PASS), read-after-write mismatch → FAIL, refus ML/event/backfill, token absent → refus, verifyTemporalState. Total suite opérateur : **24/24**. Dry-run `DRY_RUN_COMPLETE`, **0 mutation PROD, 0 appel AWS/API réel**.

## Commandes opérateur (rappel)
- Statut (lecture seule, futur) : `PHASE5C_ADMIN_TOKEN=… ./run-phase5c-prod.sh --status --config phase5c-prod.config.json`
- Emergency stop (futur) : `PHASE5C_ADMIN_TOKEN=… ./run-phase5c-prod.sh --environment prod --emergency-stop --config phase5c-prod.config.json`
- Exécution (futur, fenêtre supervisée) : `PHASE5C_ALLOW_EXECUTE=1 PHASE5C_ADMIN_TOKEN=… ./run-phase5c-prod.sh --config phase5c-prod.config.json --environment prod --execute --confirm MAZADTN-PHASE5C-PROD`
