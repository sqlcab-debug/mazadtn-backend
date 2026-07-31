# G1.4A — 02 · Experiment Engine

> **Objet** : cycle de vie des expériences. « running » = actif **EN SHADOW** (aucune
> activation réelle). Toutes les mutations auditées.

## 1. Machine d'état (Phase 3)

```
draft ──► scheduled ──► running ──► completed
  │           │           ▲  │  │
  │           └───────────┘  │  └──► cancelled
  └──► cancelled          paused ◄─┘ (running ⇄ paused)
```

| État | Signification |
|------|---------------|
| `draft` | brouillon (configuration) |
| `scheduled` | planifié |
| `running` | actif **en shadow** (affectations calculées) |
| `paused` | suspendu (sujets → control) |
| `completed` | terminé (terminal) |
| `cancelled` | annulé (terminal) |

Transitions **validées** par `ExperimentStateService` (`STATUS_TRANSITIONS`). Une transition
invalide lève 400. Chaque transition → `growth_experiment_history` + audit.

## 2. Composition d'une expérience

- **Variantes** (`growth_experiment_variants`) : `key`, `weight`, `is_control`, `config`.
  Un **control** est garanti (ajouté si absent).
- **Audiences** (`growth_experiment_audiences`) : règles de ciblage (cf. `03`).
- **Guard rails** (`growth_experiment_guardrails`) : seuils (cf. `05`).
- **traffic_percent** : palier de rollout (cf. `04`).

## 3. Opérations (API, MFA + audit)

- `create` : brouillon + variantes/audiences/guardrails.
- `update` : name/description/traffic (interdit si terminal).
- `start-shadow` : draft/scheduled/paused → **running (shadow)**.
- `pause` : running → paused.
- `rollback` : repli immédiat sur control (→ paused) + trace.
- `results` : métriques par variante + répartition + guard rails.

## 4. Aucune activation réelle

- `running` **n'active rien** : les affectations sont calculées mais **aucun consommateur
  n'est câblé** en G1.4A → aucun effet visible.
- `shadow=true` partout. En PROD, `growth.experiments.enabled` reste OFF → aucune expérience
  n'est même évaluée.

## 5. Auditabilité

Toute mutation → `growth_experiment_audit` + `growth_governance_audit` (via le contrôleur).
L'historique d'état complet est dans `growth_experiment_history`.
