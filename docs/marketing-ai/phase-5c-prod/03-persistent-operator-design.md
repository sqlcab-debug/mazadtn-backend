# Phase 5C-PROD — 03 · Persistent Operator Design

Orchestrateur : `scripts/phase5c-prod/` (Node CJS, cohérent avec l'outillage projet ; wrapper bash `run-phase5c-prod.sh` cohérent avec `deploy-backend.sh`). **EXTEND** : réutilise le chemin de rollout établi (CodeBuild→ECR→ECS), aucun second framework.

## Composants
- `lib/state-machine.cjs` — séquence stricte 22 phases + états d'échec (`STOPPED/ROLLED_BACK/FAILED/EMERGENCY_KILL`). **Aucun saut** (`canTransition` = +1 uniquement, échec toujours possible). ACK requis avant BACKUP / MANUAL_CAPTURE / SCHEDULER_ENABLE.
- `lib/guards.cjs` — gardes PURES : awsIdentityGuard, targetGuard (env var **non** suffisante seule), businessWindowClassify, immediateKill, safetyThresholdCheck (relatif baseline), **shouldEmergencyKill** (watchdog), soakComplete (horloge réelle), redactSecrets.
- `lib/flag-driver.cjs` — DryRunFlagDriver (in-memory) + RealFlagDriver (refuse dans ce sprint). **Activer ML/event-driven/backfill est impossible par construction** (§80-§84).
- `orchestrator.cjs` — modes `--dry-run` (défaut), `--status`, `--emergency-stop`, `--resume`, `--watchdog`, `--finalize`, `--execute` (verrouillé). Lock mono-runner, état persistant, heartbeat, handlers de signaux (shutdown sûr).

## État persistant (`reports/phase5c-prod/<runId>/state.json`)
runId, startedAt, currentPhase, gates{}, region/cluster/service, collectorState, schedulerState, soakStartedAt, lastHeartbeatAt, killSwitchState, currentPhase terminal. **Jamais de secret** (redaction).

## Preuves (ce sprint, local)
Dry-run complet → `DRY_RUN_COMPLETE`, 0 mutation. Tests **14/14** (state machine no-skip, guards, watchdog, flag forbidden, kill idempotent, lock mono-runner, emergency-stop, watchdog kill, fault→ROLLED_BACK, resume no-replay, execute refusé). **0 mutation PROD, 0 appel AWS.**
