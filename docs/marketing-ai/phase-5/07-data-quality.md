# Phase 5 — 07 · Data Quality

Code : `data-quality.ts`, `delta.ts`, `window-metrics.ts`, `velocity.ts`.

## Drapeaux (§18)
`COMPLETE` / `PARTIAL` (champs clés manquants) / `STALE` (mesure trop ancienne, `STALE_AFTER_MS`) / `INCONSISTENT` (régression d'un compteur cumulé monotone) + `reasons[]`.

## Régression de compteur (§17/§60/§82) — NON silencieuse
Si un compteur **cumulé monotone** baisse entre deux snapshots :
- `computeDelta` → régression signalée, delta mis à **null** (jamais `-10` utilisé comme feature normale) ;
- `assessQuality` → `INCONSISTENT` + reason `COUNTER_REGRESSION:field(a->b)`.
Les compteurs point-in-time (favoris) peuvent baisser **légitimement** (unfavorite) → pas d'anomalie.

## Delta (§16/§59)
`computeDelta(prev, next)` : deltas par champ + `regressions[]`. Ex. 10→25 vues ⇒ delta 15.

## Fenêtres & vélocité (§14/§15) — dérivés honnêtes
`windowMetric` : `viewsLastNh = cumulatif(now) − AS-OF(now−N h)`. Si aucun snapshot ne couvre la fenêtre → **null + reason** (`WINDOW_NOT_COVERED`), jamais un chiffre inventé. `velocity` = delta/heures (déterministe, pas de ML).

## Exposition
Snapshot `quality`/`quality_reasons` persistés ; `getStatus`/`getCoverage` exposent `qualityIssues` (nombre de snapshots INCONSISTENT/STALE/PARTIAL).
