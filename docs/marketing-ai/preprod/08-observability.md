# PREPROD — 08 · Observability (§30-§32)

## Sources (CloudWatch, §30/§31)
- **Log groups PREPROD distincts** (`/ecs/mazadtn-preprod-backend`, `/ecs/mazadtn-preprod-admin`), rétention 14 j. Aucun mélange avec PROD.
- Métriques ECS (CPU/mémoire/tasks), RDS (CPU/connexions/IOPS/stockage), ALB (latence/5xx).
- Logs collecteur + scheduler (backend), audit `growth_temporal_audit`, events `temporal.*`.

## Métriques temporelles à exposer en runtime (Phase 5C, §37)
`temporal_snapshot_total`, `temporal_snapshot_failure_total`, `temporal_snapshot_latency`, `temporal_lots_processed`, `temporal_quality_issue_total`, `temporal_coverage_percent` — dérivables de `getStatus`/`getCoverage` + audit ; à publier en métriques CloudWatch custom lors de l'activation.

## Alerting runtime à câbler (§32) — prérequis Phase 5C
`SNAPSHOT_FAILURE_REPEATED`, `TEMPORAL_COLLECTION_STOPPED`, `DATA_QUALITY_DEGRADED`, `COUNTER_REGRESSION`, `TEMPORAL_COVERAGE_GAP`. Logique réutilisable prête (`decision-engine/alert-logic` : répétition/hystérésis/dedup). **Câblage runtime + destination non-PROD** à réaliser en PREPROD (reste ouvert — sera validé en Phase 5C).
