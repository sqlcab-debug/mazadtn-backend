# Phase 5C-PROD — 13 · Live Operator Wiring

Ce sprint a **câblé réellement** l'opérateur (software only, 0 mutation PROD).

## Sélection des drivers (`lib/driver-factory.cjs`)
- `realControlRequested(a)` = `environment==='prod' && PHASE5C_ALLOW_EXECUTE==='1'`.
- `selectFlagDriver(realMode, cfg, deps)` → **RealFlagDriver** (`cfg.flagBackend`, token via `tokenProvider`) si realMode, sinon **DryRunFlagDriver**.
- `selectAwsDriver(realMode, cfg, deps)` → **RealAwsDriver** / **DryRunAwsDriver**.
- Prouvé statiquement : `DryRunFlagDriver` n'apparaît QUE dans les branches dry (fallback `dryFlags`, dry-run dispatch). Les branches réelles (execute / emergency-stop réel / watchdog réel) passent par `selectFlagDriver(true|realControlRequested)`.

## execute (fail-closed §8/§25)
Refus (exit 2) si l'une manque : `--environment prod`, `--confirm MAZADTN-PHASE5C-PROD`, `PHASE5C_ALLOW_EXECUTE=1`, credential `PHASE5C_ADMIN_TOKEN`. Si tout OK → drivers **réels** + `runStateMachine(real:true)`.

## AWS driver (`lib/aws-driver.cjs`)
`RealAwsDriver` (READ-ONLY réel via `execFile aws`, jamais `exec`+concat) : `callerIdentity`, `describeService`, `describeRds`, `describeSnapshots`. Mutations (`createSnapshotMUTATION`, `updateServiceMUTATION`) **lèvent une erreur** (non appelées ce sprint). Identity guard compare l'identité AWS RÉELLE (STS) à la config — jamais `cfg.awsAccount` comme identité observée.

## State machine réelle (unifiée)
`runStateMachine(a,cfg,ctx,{flags,aws,real,credentialProvider,hooks,now})` : gates AWS_IDENTITY (STS réel) → PROD_BASELINE (describe) → BACKUP (restore capability read ; snapshot=MUTATION opérateur) → BUILD/ECR/DEPLOY (hooks/runbook, HOLD si absents) → **ECS_DEPLOY vérifie flags via GET réel** (UNKNOWN≠OFF → HOLD ; forbidden ON → STOP) → MANUAL_CAPTURE (hook) → MANUAL_GATE (immediateKill) → COLLECTOR_ENABLE/SCHEDULER_ENABLE (RealFlagDriver read-after-write ; §29 credential gate) → 3 cycles → **SOAK horloge réelle** (SOAK_IN_PROGRESS si <requis) → KILL_SWITCH (order+verify) → REENABLE (credential VALID requis) → post-reenable cycle.

## Preuves (mocks, 0 réseau/AWS réel)
44/44 tests opérateur (dont 9 live-wiring) : factory, RealAwsDriver mock, execute fail-closed ×4, **run réel complet mocks → LIVE_COMPLETE** (flags pilotés, kill+reenable), identity mismatch→STOP, forbidden flag ON→STOP, flags UNKNOWN→HOLD, PII→STOP, soak<requis→SOAK_IN_PROGRESS. Backend regression 260/260. Dry-run DRY_RUN_COMPLETE.
