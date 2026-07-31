# G1.4A — 06 · Metrics

> **Objet** : métriques d'expérimentation **internes uniquement**. Persistées par variante.

## 1. Métriques (Phase 7)

`exposure`, `ctr`, `conversion`, `bounce`, `revenue`, `avg_bid`, `avg_session`, `error_rate`,
`latency`.

## 2. État en G1.4A

- **`exposure`** est dérivable **sans coupler le métier** : nombre de sujets **dans le
  trafic** par variante (`growth_experiment_assignments`).
- Les autres métriques (ctr/conversion/revenue/avg_bid/avg_session/error_rate/latency)
  nécessitent le **câblage des consommateurs** (sprint futur) → initialisées à **0** dans la
  structure (lignes créées, valeurs à alimenter plus tard).

Ce choix respecte la contrainte « aucune modif métier » : aucune jointure vers les tables
critiques (bids/payments) n'est faite en G1.4A.

## 3. Persistance & lecture

- Écriture : `ExperimentMetricsService.compute(experimentId)` → une ligne par
  `(variant, metric)` dans `growth_experiment_metrics`.
- Lecture : `latestValue(experimentId, metricKey)` (utilisé par les guard rails) +
  `results` (par variante) + dashboard.

## 4. Internes uniquement

Aucune métrique n'est exposée publiquement ni envoyée à un service externe. Les endpoints
sont **admin only**.

## 5. Câblage futur (hors G1.4A)

Pour alimenter les métriques réelles :
1. Les consommateurs journalisent leurs événements par `(experimentKey, variant, subject)`.
2. `compute()` agrège ces événements (CTR = clics/exposition, conversion = achats/exposition,
   error_rate/latency depuis l'observabilité, avg_bid depuis les enchères des sujets exposés).
3. Les guard rails déclenchent alors sur données réelles.

Ce câblage se fait **sans changer** le schéma ni l'API (les colonnes existent déjà).
