# Phase 5C-PROD — Temporal Collection Canary — Certification Record

**Status: `PRODUCTION_STATE = CERTIFIED_AND_FROZEN`**
**Freeze timestamp: 2026-09-03T21:58:18Z** · Region `eu-west-3` · Account `814383264208`

> Authoritative, read-only certification of the Phase 5C-PROD temporal-collection
> canary and the read-only Admin Temporal Monitoring UI. No production mutation was
> performed to produce this record.

---

## 1. Final verdict

| Gate | Result |
|---|---|
| `PHASE5C_PROD_CANARY_CERTIFICATION` | **PASS** |
| `DATA_QUALITY` | **PASS** |
| `REAL_SCHEDULER_CYCLES (1/2/3)` | **PASS (3/3)** |
| `REAL_WALL_CLOCK_SOAK_6H` | **PASS (~20.4h)** |
| `KILL_SWITCH_CERTIFICATION` | **PASS** |
| `ADMIN_TEMPORAL_DEPLOYMENT` | **PASS** |
| `ROLLBACK_REQUIRED` | **NO** |

---

## 2. Certified production state (frozen)

| Component | Value |
|---|---|
| Backend task definition | `mazadtn-prod-backend:508` (1/1/0, rollout COMPLETED, /health 200) |
| Backend image digest | `sha256:cd152817c8e6837f7fea6654b4e17f01f6a7bdd841f88e2af5249b704f1136c8` |
| Admin task definition | `mazadtn-prod-admin:213` (1/1/0, rollout COMPLETED) |
| Admin image tag | `exploitation-f12c-20260903-2142` |
| Admin image digest | `sha256:9c0dca1c06c4105463af0962235414e2034f155b436501959c781a7f576ebd39` |
| Admin rollback target | `mazadtn-prod-admin:212` (image `exploitation-f12c-20260830-1846`) |
| Admin authoritative build | `mazadtn-f0-backend-build:ee281c48-45c0-4736-a687-7b4353e30cc9` (SUCCEEDED) |
| Cluster | `mazadtn-prod-cluster` (FARGATE, platform 1.4.0) |
| CloudFront (admin+www+apex) | `E2HYH692MTPULH` |

---

## 3. Data-quality evidence (durable SQL)

Obtained via a single **SELECT-only** ephemeral ECS task (run-task on `:508` task
def, container command override, `BEGIN; SET TRANSACTION READ ONLY; …; ROLLBACK`)
against `mazadtn.growth_lot_temporal_snapshot`. Ephemeral task `e937cfe2…`, exit 0.

| Check | Result | Requirement |
|---|---|---|
| `duplicate_groups` (lot_id,bucket,snapshot_version) | **0** | 0 |
| `future_timestamp_rows` (captured_at > NOW) | **0** | 0 |
| Trigger distribution | MANUAL=1, PERIODIC=430, **EVENT=0** | EVENT=0 |
| `periodic_before_enable` (< 2026-09-02T22:13:28Z) | **0** | 0 |
| Quality distribution | COMPLETE=431 | all COMPLETE |
| `null_lot / null_ts / bad_version / null_bucket` | **0 / 0 / 0 / 0** | all 0 |
| Total / distinct lots / buckets | 431 / 10 / 44 | reconciles: 1 manual + 43 cycles×10 |
| captured_at range | 2026-09-02T20:57:58Z (manual) → 2026-09-03T19:30:00Z | coherent |
| Measured size | total 304 kB (table 96 kB / index 176 kB) | bounded |
| PII persistence surface | `NO_GENERIC_PAYLOAD_COLUMN` | — |
| `PII_DURABLE_SCHEMA_CHECK` | **PASS** (typed schema; UUIDs + numeric aggregates + enums + ts; no free-form/PII column) | PASS |
| `PII_CONTENT_SCAN` | `NOT_APPLICABLE` | — |
| `SYNTHETIC_HISTORY` | **PASS** (EVENT=0, periodic_before_enable=0, timeline coherent) | PASS |

> Counts are as-of certification; the scheduler remains ON, so live totals grow by
> 10 per 30-minute cycle. Growth is bounded (10 covered lots × 48 cycles/day).

---

## 4. Scheduler cycles + soak

- Collector master enabled 2026-09-02T21:37:53Z; scheduler enabled 2026-09-02T22:13:28Z.
- Cron cadence `HH:00`/`HH:30` UTC. Cycles 1/2/3 = 22:30 / 23:00 / 23:30 = **10/10** each.
- Soak: ~20.4h continuous; sampled boundaries all 10/10; 0 event-driven / ML / external;
  no backend restart; business healthy. `REAL_WALL_CLOCK_SOAK_6H = PASS`.

---

## 5. Kill-switch certification

Two authenticated feature-flag writes via `POST /api/admin/growth/flags`
(JwtAuthGuard + RolesGuard + MfaEnforcementGuard; `config.invalidate()`; value = JSON boolean).
The admin JWT never left the operator environment.

| Step | Evidence |
|---|---|
| WRITE 1 — scheduler → false | HTTP 201; `updatedAt` **2026-09-03T20:09:11.957Z**; readback false immediate + +6s; collector stayed true |
| Full natural interval OFF | **20:30Z → 21:00Z**; PERIODIC at 20:30 = **0**, at 21:00 = **0**; full-window events 726 (pipeline live = true negative); eventDriven/ml/external/fatal = 0 |
| Business health during OFF | PASS (/health, /api/lots/active, /api/lots, /api/sales, /api/categories = 200) |
| WRITE 2 — scheduler → true | HTTP 201; `updatedAt` **2026-09-03T21:03:22.645Z**; readback true immediate + +6s |
| Post-reenable real cycle | **2026-09-03T21:30:00Z = 10/10, failures 0**; exactly one cycle since reenable (no spurious execution on write) |
| Backend during whole gate | `:508`, task `4d2dcd35…` **never restarted**, health 200 |

`KILL_SWITCH_CERTIFICATION = PASS`.

---

## 6. Admin Temporal Monitoring UI deployment

- Read-only observability panel (Growth › Monitoring). Files:
  `src/lib/temporalCollection/temporalMonitor.js` (+ tests 11/11 PASS),
  `src/components/admin/growth/TemporalCollectionPanel.jsx`,
  `src/components/admin/growth/GrowthMonitoringPanel.jsx`.
- **GET-only**: panel + `useGrowthMulti` use `adminApi.get` exclusively (no POST/PUT/PATCH/DELETE,
  no polling loop). Reused GET routes only:
  `/admin/growth/data-collection/{status,storage-estimate,alerts?state=OPEN,lots/:id/history}`,
  `/admin/growth/flags`, `/settings/:key`. No new backend route; **backend change = none**.
- Build: CodeBuild `mazadtn-f0-backend-build` + `--buildspec-override buildspec-admin.yml`
  + `--source-type-override S3` + `--source-location-override <zip>`
  (`VITE_APP_MODE=admin`, `VITE_API_URL=https://api.mazadtn.com/api`, workflow-audit flags preserved).
- Diff gate: `:212` → `:213` differ **only** by the digest-pinned image
  (env/secrets/ports/logging/roles/cpu/mem identical, normalized).
- Panel shipped: literal `"Collecte temporelle"` present in live `/assets/Admin-*.js`.
- Operator visual smoke (authenticated session): Growth › Monitoring rendered; Temporal
  Collection panel VISIBLE; collector ON, scheduler ON, eventDriven OFF, backfill OFF;
  alerts panel VISIBLE; per-lot history VISIBLE; no white page.

### CI note / gotcha
`Compress-Archive` (Windows PowerShell 5.1) writes ZIP entries with **backslash**
separators, which are invalid per the ZIP spec; on Linux/CodeBuild `src\main.jsx`
becomes a filename (not a `src/` dir), so Vite reports "0 modules transformed" and
fails with `Failed to resolve /src/main.jsx`. **Build the source zip with forward-slash
entries** (e.g. .NET `System.IO.Compression.ZipArchive`, rewriting each entry name with `/`).

---

## 7. AWS write accounting

### Admin deployment gate
| Write | Count | Notes |
|---|---|---|
| Malformed `$R`/`$r` local attempt | **0** | region-collision rejected client-side; no S3 object, no build |
| S3 source uploads | 2 | `adminsrc-…223910.zip` (→ FAILED build), `adminsrc2-…224232.zip` (authoritative) |
| CodeBuild starts | 2 | `4d5d46b6` FAILED (backslash-zip), `ee281c48` SUCCEEDED |
| ECR pushes | 1 | `ee281c48` → digest `9c0dca1c…` |
| Task definitions registered | 1 | `mazadtn-prod-admin:213` |
| Admin service updates | 1 | → `:213`, rollout COMPLETED |
| Backend service updates | **0** | |
| Feature-flag writes | **0** | |
| DB / RDS / network / CF-invalidation | **0** | index.html `no-store` + hashed assets → invalidation unnecessary |

### Kill-switch gate
- Feature-flag writes = **2** (scheduler false @20:09:11Z, true @21:03:22Z). No other writes.

### Data-quality gate
- Ephemeral ECS run-task = **1** (SELECT-only, DB writes 0). No service/flag/RDS change.

### This freeze gate
- `AWS_WRITES_THIS_FREEZE_GATE = 0` · `PROD_MUTATIONS_THIS_FREEZE_GATE = 0`
  (local documentation write only).

---

## 8. Current safety state (frozen)

| Flag | Value |
|---|---|
| `growth.temporalCollection.enabled` (collector) | **ON** |
| `growth.temporalCollection.scheduler.enabled` | **ON** |
| `growth.temporalCollection.eventDriven.enabled` | OFF (absent, fail-closed) |
| `growth.temporalCollection.backfill.enabled` | OFF (absent, fail-closed) |
| `growth.ml.enabled` | OFF (absent) |
| `growth.decisionEngine.autoExecution.enabled` | OFF (absent) |
| `growth.campaigns.externalExecution.enabled` | OFF (absent) |
| `growth.monitorOnly` | true |
| `growth.externalCalls.enabled` | false |

Flags are readable read-only (no JWT) via public `GET /api/settings/:key`
(temporal keys are not in `SENSITIVE_KEYS`; global route prefix is `api`, `/health` excluded).

---

## 9. Known pre-existing issue (NOT a Phase 5C regression)

- `GET /api/sales/active` → **500**. Route conflict where the literal `active` is parsed
  as a UUID param. **Predates Phase 5C.** Not addressed in this gate. Not to be classified
  as a Phase 5C regression.

---

## 10. Future capabilities — explicitly NOT AUTHORIZED

The following remain **OFF** and must not be enabled without a new, explicit,
human-approved phase and brief:

- `EVENT-DRIVEN = NOT AUTHORIZED`
- `BACKFILL = NOT AUTHORIZED`
- `ML PRODUCTION = NOT AUTHORIZED`
- `AUTO OPTIMIZATION (decisionEngine.autoExecution) = NOT AUTHORIZED`
- `EXTERNAL CAMPAIGN EXECUTION = NOT AUTHORIZED`

---

## 11. Rollback procedures (reference only — not executed)

- **Admin UI**: `aws ecs update-service --cluster mazadtn-prod-cluster --service
  mazadtn-prod-admin --task-definition mazadtn-prod-admin:212` → wait rollout COMPLETED.
- **Backend**: `mazadtn-prod-backend:507` (`f0-release-20260830-2048`,
  `sha256:eddecdd97746fe577a409b128e7fa6f0d798008af05984ec122f48d26bafc46c`).
  Boot-DDL is additive/idempotent → no destructive DB rollback.
- **Emergency stop of collection** (kill-switch, certified): set
  `growth.temporalCollection.scheduler.enabled=false` via `POST /api/admin/growth/flags`
  (collector master may remain ON).

---

*Record generated read-only. No deployment, image build/push, task-definition
registration, service update, flag write, ECS task/exec, RDS change, or network change
was performed to produce it.*
