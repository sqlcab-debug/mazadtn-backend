# Phase 5B — 08 · Observability

## Métriques (§37) — sources disponibles
| Métrique | Source |
|---|---|
| `temporal_snapshot_total` | `COUNT(*)` snapshot + audit `temporal_capture_completed.inserted` |
| `temporal_snapshot_failure_total` | warnings logger + captures en échec (0 mesuré) |
| `temporal_snapshot_latency` | durée cycle mesurée (~144,7 ms/60 lots) |
| `temporal_lots_processed` | `res.lots` par cycle |
| `temporal_quality_issue_total` | `COUNT` snapshots INCONSISTENT/STALE/PARTIAL (`qualityIssues`) |
| `temporal_coverage_percent` | `getCoverage().temporalCoveragePercent` |

Exposées via `getStatus`/`getCoverage` (endpoints admin) + audit `growth_temporal_audit`.

## Logs (§38)
Aucune PII loggée ; pas de payload user/session complet. Les warnings ne contiennent que `lotId` + message.

## Alerting (§34/§35/§36) — réutilise Growth Alerts + `alert-logic` (P3)
Types prévus : `TEMPORAL_COLLECTION_STOPPED`, `SNAPSHOT_FAILURE_REPEATED`, `DATA_QUALITY_DEGRADED`, `COUNTER_REGRESSION`, `TEMPORAL_COVERAGE_GAP`.
- Répétition + hystérésis + dedup réutilisés de GATE 5 (`shouldOpenAlert`/`shouldResolveAlert`/`dedupKey`, `DEFAULT_ALERT_POLICY` minOccurrences 3) : un incident ponctuel n'ouvre pas forcément une alerte ; échecs répétés → **une** alerte OPEN ; retour durable → RESOLVED.
- Le câblage runtime des alertes temporelles reste à activer avec la collecte PROD (runbook §12).
