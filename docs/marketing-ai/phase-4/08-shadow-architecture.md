# Phase 4 — 08 · Shadow Architecture

## Principe (§29/§76/§119)
```
Rule Engine  → recommandation de PRODUCTION (inchangée, GATE 5)
ML Model     → prédiction SHADOW (comparaison uniquement)
```
Le ML ne décide RIEN. Après Phase 4, le seul mode autorisé pour un modèle candidat serait **SHADOW** — et **NON activé en production dans ce gate**.

## Abstraction (§26/§27/§28)
- `DecisionModel` (interface) : `predict / predictBatch / getVersion / getMetadata`.
- `RuleBasedDecisionModel` (toujours conservé) = baseline.
- `LogisticModel` = candidat éventuel.
- Le backend production ne dépend d'aucun notebook ; toute inférence future passe par cette interface.

## Versioning de prédiction (§30)
Chaque prédiction shadow porte : `modelName, modelVersion, featureVersion, trainedAt, prediction, confidence, timestamp`. Persistée dans `growth_ml_shadow_prediction` avec `rule_recommendation`, `rule_score`, `agreement`.

## Rule vs ML disagreement (§54/§55/§56)
En shadow, on stocke `ruleRecommendation / ruleScore / mlPrediction / mlConfidence / agreement`. Un rapport admin pourra afficher les divergences. **Une divergence ne favorise JAMAIS automatiquement le ML** (§56).

## Feedback loop (§61/§62)
Conceptuel : recommendation shown → accepted/dismissed → campaign draft → outcome. Les choix admin (dismiss/accept) pourront devenir des signaux, mais `human choice ≠ ground truth absolu` — jamais utilisés automatiquement comme reward.

## Expérimentation (§63/§64/§65)
Réutilise `growth-experiments`. Futur shadow experiment `RULES_ONLY` vs `RULES_PLUS_ML_SHADOW`. **Aucun budget réel** — uniquement backtest historique offline.

## Flags (§75) — PROD defaults OFF
`growth.ml.enabled=false`, `growth.ml.shadow.enabled=false`, `growth.ml.training.enabled=false`, `growth.ml.inference.enabled=false`.
