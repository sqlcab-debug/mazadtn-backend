# G1.4A — 01 · Architecture (Feature Management Platform)

> **Objet** : couche **officielle** d'activation progressive — A/B, rollout, canary,
> kill-switch, rollback automatique, audiences, métriques, guard rails. **Tout OFF**,
> **aucune expérimentation active**, **aucun changement visible**. Décisions déterministes
> et auditables. Ne modifie aucun moteur.

## 1. Vue d'ensemble

```
Consommateurs (Homepage, Reco, SEO, CRM, Emails, Feed)
        │  "is feature enabled for this user?"
        ▼
FeatureDecisionService  ── gate (growth.enabled + experiments.enabled)
        │  1. expérience running pour ce feature ?
        │  2. affectation stable en cache ?
        │  3. audience ?          → AudienceService (déterministe)
        │  4. trafic ?            → TrafficSplitterService (hachage stable)
        │  5. variante pondérée ? → TrafficSplitterService
        ▼
{ enabled, variant, experimentKey, reason }   (défaut = control/disabled)

Admin ── ExperimentService (CRUD + state machine) ── GuardrailsService (rollback auto)
                                                   ── ExperimentMetricsService
         └────────────── growth_experiment(s)_* (audit) ──────────────┘
```

## 2. Objectif stratégique

Toute activation future (Homepage, CRM, SEO, IA, Emails, Recommandations) devra **passer par
cette plateforme**. Aucun module ne sera activé directement.

## 3. Déterminisme & stabilité (cœur)

- **Affectation stable** : `sha1(expKey|subjectKey)` → bucket 0..9999. Un sujet garde
  **toujours** la même variante. Sans `Math.random`, sans état, reproductible.
- **Trafic** : seuil sur le bucket (1/5/10/20/50/100 %).
- **Variante** : sélection pondérée stable (second hachage).
- **Persistance** : les affectations sont mémorisées (`growth_experiment_assignments`) pour
  garantir la stabilité même si les poids changent.

## 4. Sûreté (aucune activation)

- **Gate** : plateforme OFF → `decide()` renvoie `control/disabled` (`reason=platform_off`).
- **Aucune expérience** créée/running en PROD → `no_running_experiment` → control.
- **Aucun consommateur câblé** en G1.4A → aucun effet visible.
- `shadow=true` sur expériences/affectations.

## 5. Composants

| Composant | Rôle |
|-----------|------|
| `FeatureDecisionService` | Contrat consommateurs (`decide`/`isEnabled`), **exporté** |
| `TrafficSplitterService` | Répartition déterministe (pur) |
| `AudienceService` | Matching d'audience (pur) |
| `ExperimentStateService` | Machine d'état (pur) |
| `ExperimentService` | CRUD + transitions + start-shadow/pause/rollback |
| `GuardrailsService` | Seuils + rollback automatique |
| `ExperimentMetricsService` | Métriques internes |
| `ExperimentsCron` | Évaluation périodique (gaté) |
| `ExperimentsDashboardService` | Observabilité |

## 6. Feature flags

`growth.enabled` + `growth.experiments.enabled` (OFF). OFF → décisions = control ; cron inerte.

## 7. Persistance (8 tables)

`experiments, experiment_variants, experiment_audiences, experiment_assignments,
experiment_metrics, experiment_guardrails, experiment_history, experiment_audit`.
