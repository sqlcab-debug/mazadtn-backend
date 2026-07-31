# G1.4A — 05 · Guard Rails

> **Objet** : seuils automatiques de sécurité. Si un seuil est franchi → **rollback
> automatique** (ou pause).

## 1. Métriques surveillées (Phase 6)

`error_rate`, `latency` (temps de réponse), `conversion`, `bids` (enchères), `payment`,
`ctr` (taux de clic).

## 2. Définition d'un garde-fou

`growth_experiment_guardrails` : `{ metric_key, threshold, direction (above|below), action
(rollback|pause) }`. Exemples :
- `error_rate > 0.05` → **rollback**
- `latency > 500` (ms) → **rollback**
- `conversion < 0.01` → **pause**

## 3. Évaluation

`GuardrailsService.evaluate(experimentId)` :
1. lit la dernière valeur de chaque métrique (`growth_experiment_metrics`) ;
2. `isBreached(value, threshold, direction)` (pur) ;
3. si franchi → marque `triggered_at` + `last_value` ;
4. si une action `rollback` est présente → **rollback automatique** (repli control → pause) ;
   sinon `pause`.

## 4. Rollback automatique

Le rollback via guard rail appelle `ExperimentService.rollback()` → statut `paused` +
historique `rollback:<metric>` + audit. Les sujets **retombent immédiatement sur control**
(la décision voit un statut ≠ running → `no_running_experiment`). **Réversible**.

## 5. Cron

`ExperimentsCron` (toutes les 5 min, **gaté**) recalcule les métriques + évalue les guard
rails des expériences `running`. OFF par défaut (aucune expérience running en PROD) → inerte.

## 6. Sûreté

- `evaluate` **ne lève jamais** (try/catch) → une panne n'affecte rien.
- En G1.4A, les métriques réelles sont quasi vides (consommateurs non câblés) → **aucun
  déclenchement** en pratique ; la mécanique est néanmoins **fonctionnelle et testée**
  (seuil franchi → rollback appelé).
