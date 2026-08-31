# Phase 4 — 01 · ML Use-Case Assessment

Code : `src/modules/ml-readiness/use-case-assessment.ts` (+ `use-case-assessment.spec.ts`).

## Matrice (§16/§17)
| Cas | Valeur | Label dispo | Features | Échantillon | Risque | Explicabilité | Data readiness | Recommandé ? |
|---|---|---|---|---|---|---|---|---|
| **Promotion Priority** | HIGH | oui (`LOT_GETS_BIDDER`) | oui | dépend volume | LOW | HIGH | dépend readiness | **Non** — Rule Engine couvre déjà |
| **Bidder Probability** | HIGH | oui | oui | dépend volume | MEDIUM | MEDIUM | dépend readiness | **Non** |
| **Channel Optimization** | MEDIUM | non | non (pas de métriques provider) | non | HIGH | MEDIUM | **NOT_READY** | Non |
| **Budget Optimization** | MEDIUM | non | non | non | HIGH | LOW | **NOT_READY** | Non |
| **Auction Outcome** | MEDIUM | oui (`LOT_SOLD`) | oui | dépend | MEDIUM | MEDIUM | NOT_READY (financier incomplet) | Non |

## Justifications structurelles (non négociables)
- **Budget Optimization → NOT_READY** : campagnes DRY-RUN → aucun historique réel `spend ↔ outcomes` (§18). Ne jamais entraîner sur des budgets DRY-RUN (§105).
- **Channel Optimization → NOT_READY** : aucune métrique provider (impressions/clics/spend) (§19). L'attribution interne pourrait servir à de l'exploratoire *si* statistiquement suffisante — elle ne l'est pas.
- **Auction Outcome** : dépend du prix de réserve et du paiement ; données financières incomplètes (§104).
- **Promotion Priority / Bidder Probability** : seuls cas dont le label est calculable. Ils restent gouvernés par la baseline Rule Engine tant qu'un backtest ne la bat pas en SHADOW.

**Conclusion** : au plus 1–2 cas candidats sur le papier, aucun recommandé en activation. C'est acceptable (§17).
