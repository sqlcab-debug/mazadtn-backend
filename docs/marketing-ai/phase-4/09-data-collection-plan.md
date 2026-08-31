# Phase 4 — 09 · Data Collection Plan

Puisque les données réelles sont `NOT_READY`, voici ce qui manque (en volumes, sans promesse temporelle inventée — §15).

## 1. Historisation temporelle (blocage #1 — `NO_TEMPORAL_HISTORY`)
Sans elle, aucun snapshot AS-OF passé n'est reconstructible → **prérequis absolu** avant tout ML.
- Historiser périodiquement l'état des lots actifs (vues, favoris, inscriptions, enchérisseurs) — p. ex. capture quotidienne + aux instants J-7/J-3/J-1/H-3.
- Réutiliser le bus `emitGrowth` + une table de séries (additive) — à concevoir en Phase 5 si GO.

## 2. Volume labellisé (seuils `DATA_MINIMUMS`)
| Besoin | Cible | Manque (dépend du réel) |
|---|---|---|
| Snapshots labellisés | ≥ 500 | `500 − closedLots` |
| Labels positifs (`LOT_GETS_BIDDER`) | ≥ 100 | calculé à l'audit |
| Labels négatifs | ≥ 100 | calculé à l'audit |
| Historique | ≥ 180 j | `180 − historyDays` |

`recommendedNextSteps[]` de `computeMLReadiness()` chiffre ces manques automatiquement à chaque audit.

## 3. Attribution (couverture < 40 %)
Activer proprement la capture first-party (consent-gated) pour fiabiliser `trackingQuality` / canaux.

## 4. Liaison financière (Budget/ROAS)
Compléter `payments`/`financial_settlement` (cf. audit facturation) pour rendre Budget/Auction Outcome envisageables.

## 5. Historique publicitaire réel (Budget/Channel)
Requiert des campagnes RÉELLES (spend/impressions/clics/conversions provider) — hors périmètre tant que l'exécution externe reste OFF. **Les campagnes DRY-RUN ne comptent jamais comme ground truth** (§105).

## Ordre recommandé
1) Historisation temporelle → 2) accumulation volume/labels → 3) attribution → 4) financier → 5) (éventuel) historique publicitaire réel. Re-mesurer via `POST /admin/growth/ml/readiness/recompute` à chaque étape.
