# ADR-026 — Rule Engine = Baseline officielle

**Statut** : Accepté (Phase 4).

## Contexte
Comparer un ML à un « random guess » est trompeur. Le système possède déjà un Rule Engine déterministe et explicable (GATE 5).

## Décision
Le Rule Engine (`evaluate()`, `RULES_V1`) devient la **baseline officielle**, enveloppé derrière `DecisionModel` (`RuleBasedDecisionModel`) — réutilisation, pas de second moteur. Tout ML candidat est comparé à lui sur le MÊME test set temporel, avec des métriques définies AVANT l'entraînement (Precision@K primaire, ROC-AUC, PR-AUC, Brier).

## Conséquences
- Le ML doit **battre** la baseline d'un gain minimal (ADR-028) pour devenir candidat.
- Le Rule Engine est **toujours conservé** ; le ML ne le remplace jamais automatiquement.
- Baseline évaluée systématiquement dans chaque backtest (§96).
