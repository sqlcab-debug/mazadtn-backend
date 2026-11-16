# Phase 5B — 11 · PROD Activation Criteria

## Critères objectifs (§65/§78) — état
| Critère | Seuil | PREPROD-local (fixtures) |
|---|---|---|
| DDL | PASS | **PASS** (2×, 0 erreur) |
| Cycles scheduler | ≥ 5 PASS | **PASS** (6, avance simulée) |
| Duplicate count | 0 | **0** |
| PII | 0 | **0** |
| Leakage / synthetic history | 0 | **0** |
| Business regressions | 0 | **0** |
| Collector fail-open | PASS | **PASS** |
| Observability | PASS | **PASS** (sources en place) |
| Rollback | PASS | **PASS** |
| DB growth | ACCEPTABLE | **ACCEPTABLE** (~794 o/snapshot ; 500 lots ≈ 6,5 Go/an) |
| Latency | ACCEPTABLE | **~2,4 ms/lot** |
| N+1 | absent | **absent** (2+N) |

## Réserve d'honnêteté avant PROD
Ces preuves sont **PREPROD-local sur fixtures**, avance de temps simulée, **sans soak temps-réel** ni PREPROD managé avec données réelles anonymisées. Avant PROD, il est **recommandé** (non bloquant pour l'ingénierie) de :
1. rejouer sur un PREPROD managé avec données réelles anonymisées ;
2. effectuer un **soak temps-réel** (plusieurs cycles scheduler réels sur ≥ 24 h) ;
3. remesurer la croissance DB réelle.

## Config PROD proposée (§66/§67) — PROPOSITION, NON APPLIQUÉE
- Cadence : **30 min** (défaut ; ajustable selon charge).
- Batch : tous les lots actifs/à venir (profil 2+N).
- Debounce window : **5 min**.
- Rétention : **24 mois** (outcomes jamais supprimés).
- Alertes : minOccurrences 3, hystérésis 24 h, dedup par (entity, type).
- Mode initial PROD : **COLLECTION ONLY, scheduler seul** ; event-driven **plus tard** (§71/§72). ML reste **OFF**.

Ces valeurs ne sont **pas appliquées** (§67).
