# Phase 4 — 06 · Rule Engine Baseline

Code : `model/rule-based-decision-model.ts`, `backtest.ts`, `metrics.ts`.

## Le Rule Engine (GATE 5) = BASELINE OFFICIELLE (§20)
`RuleBasedDecisionModel` enveloppe `evaluate()` (decision-engine) derrière l'abstraction `DecisionModel`. Il RECONSTRUIT `DecisionInputs` depuis le vecteur de features (mêmes signaux) et dérive une probabilité **déterministe** alignée sur le label — aucun apprentissage, aucun aléa. Tout ML doit le battre (pas seulement battre un « random guess »).

## Métriques (définies AVANT tout entraînement — §41)
`metrics.ts` : precision/recall/F1, ROC-AUC (Mann–Whitney, rangs moyens), PR-AUC (average precision), **Precision@K** (métrique métier centrale, §22), Brier (calibration, §46). `pickThreshold()` choisit le seuil sur la validation (jamais 0.5 en dur, §47).

## Backtest historique (§57/§59)
`runBacktest()` exécute le Rule Engine ET le modèle candidat sur le MÊME test set temporel jamais vu, sans fuite (leakage guard en amont). Le baseline est toujours évalué (§96). Métriques présentes : Precision@K, ROC-AUC, PR-AUC, Brier.

## Coût des erreurs (§23)
- Faux positif (lot signalé « besoin marketing » à tort) → temps admin / budget potentiel gaspillé.
- Faux négatif (lot nécessitant promotion non détecté) → opportunité de vente manquée.
→ Métrique privilégiée = **Precision@K** (l'admin traite surtout le top-K).
