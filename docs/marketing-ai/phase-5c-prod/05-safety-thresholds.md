# Phase 5C-PROD — 05 · Safety Thresholds

Config `phase5c-prod.config.json` → `safety{}`. Seuils RELATIFS à la baseline T0 (§33/§34), défauts conservateurs, override opérateur possible.

| Seuil | Défaut | Type |
|---|---|---|
| apiLatencyFactor | 2.0 | latence API > baseline × facteur |
| dbCpuMaxPct | 85 | CPU RDS soutenu |
| connUtilMaxPct | 85 | utilisation connexions |
| cycleDurationRatio | 0.5 | durée cycle / intervalle scheduler |
| driftMsMax | 300000 (5 min) | drift scheduler |
| maxConsecutiveFailures | 3 | échecs consécutifs |

## KILL IMMÉDIAT (aucune tolérance, §35) — `guards.immediateKill`
PII>0, duplicates>0, future leakage>0, synthetic history>0, bid flow FAIL, deadlock imputable collecteur.

## KILL contrôlé (§36) — `guards.safetyThresholdCheck`
saturation DB soutenue, connexions dangereuses, contention de verrous, overlaps répétés, échecs répétés, régression majeure de latence API, croissance stockage anormale.

Tous les seuils absolus initiaux doivent être calibrés après la baseline T0 réelle (aucune valeur PROD inventée).
