# Phase 5B — 00 · PREPROD Baseline

## Objectif
Faire fonctionner **réellement** le collecteur temporel dans un environnement non-prod, sur plusieurs cycles, et prouver stabilité / idempotence / performance / volumétrie / qualité / 0 PII / 0 leakage / 0 impact métier / observabilité / rollback — **avant** toute activation PROD. PROD jamais touchée.

## Git safety (§1)
- Branche : `feat/pv-huissier-content`.
- Phase 5 non commitée (untracked : `src/modules/temporal-collection/`, `src/database/migrations/temporal-collection.ddl.ts`, `docs/marketing-ai/phase-5/`, `reports/phase5-http-e2e.ts` ; modifiés additifs : `app.module.ts`, `migrations.service.ts`, `growth.constants.ts`, `growth-config.service.ts`, `ml-readiness.service.ts`).
- Gates 0.5→4 commités (`80de3a4`/`ec1b38d`). **Aucune** opération destructive.

## Phase 5 freeze (§2) — baseline vert reconfirmé
- Backend build (`tsc -p tsconfig.build.json`) : **exit 0**.
- Unit temporal+ml+decision : **126/126**.
- Frontend unit : **7/7**. Playwright : **PASS** (0 externe).

## Environnement de validation (§3/§4) — établi FACTUELLEMENT
| Élément | Constat |
|---|---|
| PREPROD managé (cloud, données anonymisées) | **N'EXISTE PAS encore** — `dev-clone-plan/` = *plan*, `local-dev-setup/` = scripts de provisioning |
| `.env` local | `NODE_ENV=development`, `DB_HOST=127.0.0.1`, `DB_NAME=mazadtn` (dev local) |
| Environnement de validation utilisé | **PostgreSQL 16 LOCAL ÉPHÉMÈRE** (Docker/WSL) — `db=mazadtn_test`, `localhost:5433`, `TimeZone=UTC`, `NODE_ENV≠production`, **aucune** connexion PROD/AWS |
| Données | **FIXTURES contrôlées** (60 lots actifs + 1 clos) — **aucune copie de données/PII PROD** (§47) |
| Cible = PROD ? | **NON** — prouvé (db `mazadtn_test`, éphémère, pas de secrets prod) (§4) |

## Honnêteté (§55/§61)
- Résultats = **PREPROD-local sur fixtures**, pas un PREPROD managé avec données réelles anonymisées.
- Multi-cycle = 6 cycles avec **avance de temps simulée** (buckets 30 min), exécutés en ~1 s wall-clock. **Aucun soak temps-réel multi-heures n'a été effectué** ; durée réelle rapportée telle quelle.
- Backup/snapshot DB : environnement éphémère jeté après test (équivalent snapshot). En PROD, backup réel exigé (runbook §12).
