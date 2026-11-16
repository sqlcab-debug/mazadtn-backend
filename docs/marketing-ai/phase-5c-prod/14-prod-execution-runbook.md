# Phase 5C-PROD — 14 · PROD Execution Runbook (commandes exactes — NON exécutées)

> Fenêtre opérateur supervisée ≥ 11h. Config réelle `phase5c-prod.config.json` (gitignored, sans secret). Token via env, jamais en CLI/repo.

## Pré-vol (read-only)
```
aws sts get-caller-identity            # identité PROD (814383264208 / eu-west-3)
export PHASE5C_ADMIN_TOKEN='<jwt admin MFA, en mémoire seulement>'
./run-phase5c-prod.sh --config scripts/phase5c-prod/phase5c-prod.config.json --environment prod --status
```
Vérifier : credential VALID, collector/scheduler/event/backfill/ML = OFF, cible AWS = PROD.

## Backup (opérateur — MUTATION contrôlée, hors runner ce sprint)
```
aws rds create-db-snapshot --db-instance-identifier mazadtn-prod-postgres \
  --db-snapshot-identifier mazadtn-phase5c-prod-$(date +%Y%m%d-%H%M%S) --region eu-west-3
# attendre status=available
```

## Déploiement (chemin existant, flags OFF)
Réutiliser `deploy-backend.sh` (CodeBuild→ECR→task-def→`ecs update-service`), image de l'HEAD approuvé, tous flags temporels OFF. Vérifier health + smoke.

## Exécution supervisée (runner réel)
```
PHASE5C_ALLOW_EXECUTE=1 PHASE5C_ADMIN_TOKEN='<jwt>' \
./run-phase5c-prod.sh --config scripts/phase5c-prod/phase5c-prod.config.json \
  --environment prod --execute --confirm MAZADTN-PHASE5C-PROD
```
Le runner exécute la state machine (AWS reads réels, flags réels, soak horloge réelle). SOAK <6h → `SOAK_IN_PROGRESS` (reprendre via `--resume`). Surveiller `--status`. Watchdog planifié (`--watchdog` toutes ~5 min).

## Réauth avant H+8 (voir 16-credential-reauth.md). Emergency stop : voir 15-emergency-stop.md.

## Finalisation
```
./run-phase5c-prod.sh --config … --environment prod --finalize   # refuse un PASS prématuré (<6h réelles)
```
**DO NOT EXECUTE dans ce sprint logiciel.**
