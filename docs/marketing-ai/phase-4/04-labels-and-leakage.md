# Phase 4 — 04 · Labels & Leakage

Code : `label-definitions.ts`, `leakage-guard.ts`, `temporal-snapshot.ts` (+ specs).

## Labels (§7)
| Label | Définition | Calculable |
|---|---|---|
| `LOT_GETS_BIDDER` | ≥1 enchérisseur distinct avant clôture | **oui** |
| `LOT_GETS_MULTIPLE_BIDDERS` | ≥2 enchérisseurs distincts | oui |
| `LOT_SOLD` | lot adjugé | oui (dépend réserve/paiement) |
| `REGISTRATION_TO_BIDDER` | inscrit → enchérisseur du lot | **non** (liaison non fiable) |
| `HIGH_PRIORITY_MARKETING_NEED` | a sous-performé (0 enchérisseur) = besoin avéré | oui (proxy) |

Le label est calculé à partir de l'issue FUTURE (`computeLabel`) et n'entre JAMAIS dans les features.

## Anti-fuite (§8) — CRITIQUE
`leakage-guard.ts` détecte 5 cas :
1. `UNKNOWN_FEATURE` (hors registre)
2. `FUTURE_FEATURE` (leakageRisk = FUTURE)
3. `PII_FEATURE`
4. `TEMPORAL_LEAKAGE` (`featureAsOfMs[f] > decisionInstant`)
5. `LABEL_NOT_FUTURE` (clôture ≤ instant de décision → pas un « futur »)

`validateDatasetLeakage()` = FAIL si la moindre fuite. Le dataset builder **lève `DatasetLeakageError`** avant toute construction (§94).

## Tests anti-leakage explicites (§84)
- feature `finalBid` volontaire → FAIL (`FUTURE_FEATURE`) ;
- feature datée après T → `TEMPORAL_LEAKAGE` ;
- clôture ≤ T → `LABEL_NOT_FUTURE` ;
- `sellerEmail` → `PII_FEATURE`.

## Interdits en feature (§34)
winner, finalBid, payment, settlement, finalCommission, future bids/pageviews.
