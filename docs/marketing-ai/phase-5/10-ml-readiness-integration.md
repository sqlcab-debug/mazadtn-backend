# Phase 5 — 10 · ML Readiness Integration

Code : `ml-readiness.service.ts` (`assessProductionReadiness`).

## Branchement (§36)
`MLReadinessService` lit désormais la source temporelle (lecture seule) :
- `snapshotCount`, `lotsWithTemporalCoverage`, `temporalHistoryDays`, `checkpointCoverage{J-7,J-3,J-1,H-3}`.
- `temporalHistoryReconstructable = snapshotCount > 0`.

**Aucun modèle n'est entraîné** (§36).

## Le score ne monte PAS artificiellement (§37) — garde-fou clé
- La simple existence de la table **ne change rien** : tant qu'il n'y a aucun snapshot, `NO_TEMPORAL_HISTORY` reste un blocage.
- Dès qu'il y a des snapshots, `NO_TEMPORAL_HISTORY` est **levé**, mais le volume ML (`sampleCount = min(closedLots, snapshotCount)`), l'historique et les labels **réels** continuent de borner la readiness → toujours `NOT_READY` avec peu de données.
- Prouvé en E2E (§68/§83) : après quelques snapshots, `productionMlReadiness = NOT_READY`, `NO_TEMPORAL_HISTORY` absent, mais `INSUFFICIENT_SAMPLES` présent → **pas de readiness fabriquée**.

## Mesures exposées (§38/§39/§40)
`temporalHistoryDays`, `snapshotCount`, `lotsWithTemporalCoverage`, `checkpointCoverage`, et via l'endpoint data-collection : `temporalCoveragePercent`, couverture J-7/J-3/J-1/H-3, `status` de collecte.
