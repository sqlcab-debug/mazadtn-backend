# Phase 5C-PROD — 01 · Runtime Alerting + PROD Paths (pre-flight)

Ce sprint a **fermé le gap logiciel** « runtime temporal alerting + observability ». Aucune action PROD. Tout prouvé en local/CI (voir `reports/phase5c-alerting-e2e.ts`).

## Alerting runtime — implémenté & prouvé
- 8 types (§4) : `TEMPORAL_COLLECTION_STOPPED`, `SNAPSHOT_FAILURE_REPEATED`, `DATA_QUALITY_DEGRADED`, `COUNTER_REGRESSION`, `TEMPORAL_COVERAGE_GAP`, `SCHEDULER_DRIFT_HIGH`, `TEMPORAL_CYCLE_OVERLAP`, `TEMPORAL_CYCLE_TOO_SLOW`. Sévérités INFO/WARNING/CRITICAL.
- Règles PURES déterministes (`alerting/temporal-alert-rules.ts`), seuils configurables (`TEMPORAL_ALERT_*`).
- **Dédup** par fingerprint stable (type+env+component+scope ; aucun champ volatil/PII) → 1 alerte active ; occurrences++.
- **Auto-résolution** + **réouverture** (nouvelle occurrence après RESOLVED). Anti-flapping via seuils fenêtrés.
- **Fail-open absolu** : alerting cassé ⇒ collecte OK ; collecte cassée ⇒ métier OK (prouvé E2E : table d'alerte absente → collecte + `lots` intacts).
- Watchdog `COLLECTION_STOPPED` (cron 5 min) — tourne dès collecte activée, ne se déclenche PAS si arrêt volontaire (flags OFF).
- Table additive `growth_temporal_alert` (idempotente), audit `growth_temporal_audit`, events `temporal.alert_*`.
- Admin API RBAC : `GET /alerts`, `GET /alerts/health`, `GET /alerts/:id`, `POST /alerts/:id/ack` (aucune exposition publique). UI ML Readiness : santé + alertes actives.

## Observabilité runtime (§25/§37) — valeurs réelles exposées
`temporal_snapshot_total`, `temporal_snapshot_failure_total`, `temporal_snapshot_latency_ms`, `temporal_lots_processed`, `temporal_quality_issue_total`, `temporal_coverage_percent`, `temporal_cycle_duration_ms`, `temporal_scheduler_drift_ms`, `temporal_cycle_overlap_total`, `temporal_alert_total/active/resolved_total` — via `GET /alerts/health`. Labels SAFE uniquement (§26), aucune PII.

## CloudWatch mapping (§60)
| Signal | Où l'opérateur le voit |
|---|---|
| ECS CPU/mémoire/tasks | CloudWatch ECS (`mazadtn-prod-backend`) |
| RDS CPU/connexions/IOPS/latence | CloudWatch RDS (`mazadtn-prod-postgres`) |
| Métriques temporelles app | `GET /admin/growth/data-collection/alerts/health` (+ publier en métriques custom à l'activation) |
| Alertes actives | `GET /admin/growth/data-collection/alerts?state=OPEN` + UI |
| Logs cycle/alerte | log group `/ecs/mazadtn-prod-backend` (structurés, sans PII) |

## Deployment path (§61/§62) — FACTUEL
- **`TERRAFORM_NOT_REQUIRED_FOR_APP_ROLLOUT`** : le rollout applicatif backend utilise **CodeBuild → ECR → clone task-def → `ecs update-service`** (scripts `deploy-backend.sh`, `buildspec-f0.yml` ; cf. mémoire « Méthode déploiement backend »). La DDL temporelle s'applique **au boot** via `MigrationsService` (additive/idempotente) — pas de terraform. Terraform ne resterait requis que pour une **mutation d'infrastructure** (aucune n'est nécessaire pour ce collecteur).
- Chemin : build image → push ECR → nouvelle task-def (image swap) → `ecs update-service` → health check → rollback = revenir à la task-def précédente.

## Backup path (§63) — à exécuter par l'opérateur (non exécuté ici)
- Vérifier backups automatiques RDS activés ; `aws rds create-db-snapshot --db-instance-identifier mazadtn-prod-postgres --db-snapshot-identifier temporal-preflight-<ts>` avant DDL ; vérifier `status=available`.

## Rollback path (§64)
1. **Kill-switch applicatif** (immédiat, sans redeploy) : `growth.temporalCollection.enabled=false` (+ `scheduler=false`) → 0 nouveau snapshot ; snapshots conservés (§59).
2. **Rollback code** si nécessaire : `ecs update-service` vers la task-def précédente.
3. Aucune suppression automatique de données.

## PROD alert validation plan (§58)
| Alerte | Classe |
|---|---|
| TEMPORAL_COLLECTION_STOPPED | **SAFE_ACTIVE** (kill-switch pendant fenêtre planifiée) |
| SNAPSHOT_FAILURE_REPEATED | **PASSIVE** (observer) / injection collector-only contrôlée |
| DATA_QUALITY_DEGRADED | **PASSIVE** |
| COUNTER_REGRESSION | **DO_NOT_TRIGGER_IN_PROD** (ne jamais corrompre de vraies données) |
| SCHEDULER_DRIFT / CYCLE_OVERLAP / TOO_SLOW | **PASSIVE** |
| DEADLOCK / saturation | **DO_NOT_TRIGGER** (§59 pas de chaos dangereux) |

## Statut
Gap logiciel **fermé**. Reste, hors de ce sprint : l'ouverture d'une **fenêtre opérateur** pour le déploiement PROD + soak réel (docs `00-...operator-runbook.md`). ML OFF, event-driven OFF, backfill OFF.
