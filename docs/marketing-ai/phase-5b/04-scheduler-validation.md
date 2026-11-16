# Phase 5B — 04 · Scheduler Validation

## Activation (§14/§15)
`enabled=ON` + `scheduler=ON` ; `backfill=OFF`, `eventDriven=OFF`. Cadence réelle = `@Cron('0 */30 * * * *')` (30 min, `DEFAULT_CAPTURE_INTERVAL_MS` centralisé). En validation, `captureActiveBatch(now)` (ce qu'appelle le cron) est invoqué sur **6 cycles** à buckets distincts.

## Multi-cycle (§16) — mesuré
| Cycle | Lots | Insérés | Durée | Latence/lot |
|---|---|---|---|---|
| 0 | 60 | 59* | 173 ms | 2,88 ms |
| 1 | 60 | 60 | 163 ms | 2,72 ms |
| 2 | 60 | 60 | 120 ms | 2,00 ms |
| 3 | 60 | 60 | 149 ms | 2,48 ms |
| 4 | 60 | 60 | 134 ms | 2,23 ms |
| 5 | 60 | 60 | 129 ms | 2,15 ms |

*Cycle 0 : 1 skip idempotent (chevauchement avec la capture manuelle du même bucket). **Durée moyenne cycle = 144,7 ms** ; **~2,4 ms/lot**.

> **Honnêteté (§61)** : cycles exécutés avec **avance de temps simulée** (buckets 30 min), ~1 s wall-clock total. **Aucun soak temps-réel multi-heures** effectué.

## Idempotence réelle (§17/§18)
- Rejeu du **même bucket** (cycle 2 relancé) → **0** nouvelle snapshot.
- Audit SQL `GROUP BY lot_id,bucket,snapshot_version HAVING COUNT(*)>1` → **0 ligne**.

## Restart idempotence (§42)
Nouvelle instance de service, rejeu du même bucket → **0** duplication.

## Failure rate (§59)
Captures tentées **360** · insérées **359** · skips idempotents **1** · **erreurs 0** · **taux d'échec 0 %**.
