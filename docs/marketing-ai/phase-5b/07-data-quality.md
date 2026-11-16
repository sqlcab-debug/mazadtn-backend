# Phase 5B — 07 · Data Quality

## Distribution (§60) — mesurée
`COMPLETE = 422`, `INCONSISTENT = 1`, `STALE = 0`, `PARTIAL = 0` (sur fixtures).

## Régression de compteur (§26) — contrôlée
- Snapshot précédent `lot_views=1000`, puis `view_count=5` → capture → **`quality=INCONSISTENT`** **persistée** (`COUNTER_REGRESSION:lotViews(1000->5)`), delta non silencieux. Non masqué.

## Stale (§27) & Partial (§28)
- `STALE` : snapshot au-delà de `STALE_AFTER_MS` (90 min) vs now (couvert par les tests unit).
- `PARTIAL` : signal non critique manquant → snapshot conservé (pas rejeté), drapeau `PARTIAL` (couvert par les tests unit).

## Couverture temporelle (§29/§30) — mesurée, HONNÊTE
| Métrique | Valeur |
|---|---|
| Snapshots | 423 |
| Lots couverts | 61 |
| History days | 8 (fixtures) |
| Temporal coverage % | 100 (des lots suivis) |
| J-7 | **0 %** (fenêtre non atteinte par les fixtures) |
| J-3 | 98,4 % |
| J-1 | **0 %** |
| H-3 | **0 %** |

Les checkpoints non atteints sont rapportés **0 % / N/A**, jamais fabriqués (§30/§49).
