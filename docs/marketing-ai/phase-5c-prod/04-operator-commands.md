# Phase 5C-PROD — 04 · Operator Commands

Toutes via `scripts/phase5c-prod/run-phase5c-prod.sh` (→ `orchestrator.cjs`).

| Commande | Effet | Mutation |
|---|---|---|
| `--dry-run --config <cfg>` | Valide config + state machine + gardes, génère rapport | Aucune |
| `--status --run-id <id> --evidence-root <dir>` | Lecture seule de l'état + flags | Aucune |
| `--watchdog --run-id <id> --evidence-root <dir>` | Vérifie heartbeat ; si canary actif + périmé → kill temporal | Flags temporal OFF si stale |
| `--emergency-stop` | collector OFF + scheduler OFF + vérif | Flags temporal OFF |
| `--resume --run-id <id>` | Reprend depuis l'état (ne rejoue pas deploy/DDL/capture) | selon phase |
| `--finalize` | Verdict final (seulement après ≥6h + gates) | Aucune |
| `--execute --environment prod --confirm MAZADTN-PHASE5C-PROD` | Exécution réelle | **Verrouillé** ce sprint |

## Commande DRY-RUN (exécutée ce sprint)
```
./run-phase5c-prod.sh --config phase5c-prod.config.test.json --dry-run
```
→ `VERDICT: DRY_RUN_COMPLETE`, 0 mutation.

## Commande d'exécution FUTURE (NE PAS lancer sans fenêtre supervisée)
```
PHASE5C_ALLOW_EXECUTE=1 ./run-phase5c-prod.sh \
  --config phase5c-prod.config.json --environment prod \
  --execute --confirm MAZADTN-PHASE5C-PROD
```
Requiert : `--environment prod` + `--confirm MAZADTN-PHASE5C-PROD` + `PHASE5C_ALLOW_EXECUTE=1` + RealFlagDriver câblé (non fait ce sprint) → sinon REFUS, 0 mutation.
