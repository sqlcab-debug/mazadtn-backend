# G1.1 — 01 · Architecture (Smart Alerts Engine)

> **Objet** : premier **consommateur métier** du Growth Engine, mais 100 % **PASSIF
> (SHADOW)**. Il calcule *qui / pourquoi / quand / quel canal / quelle priorité*
> **sans envoyer le moindre message**. Additif, gaté OFF, monitor-only, aucun appel externe.

## 1. Position dans l'architecture

```
[métier] --emitGrowth()--> EventEmitter2 (bus neutre 'growth.domain-event')
                                 |                         |
                    (G1.0) GrowthWiringService     (G1.1) AlertsShadowListener
                       shadow tracking               |  gate growth.enabled + growth.alerts.enabled
                                                      v
                                            AlertMatchService (cœur)
                                     ┌───────────────┼────────────────┐
                              RuleEngine        Consent/Frequency   Scheduler
                                     └──────── growth_alert_* (SHADOW) ────────┘
                                        matches · history · frequency · audit
```

- Le Smart Alerts Engine est un **2ᵉ écouteur** du bus neutre (le 1ᵉʳ étant le wiring G1.0).
- Il n'utilise **que les 11 événements déjà câblés** (aucun nouvel événement créé).
- Le métier n'importe **rien** de ce module → **découplage total** conservé.

## 2. Contrainte absolue respectée

> Le moteur d'enchères **ne doit jamais attendre** le moteur d'alertes.

- Écouteur `@OnEvent(..., { async: true })` → `emit()` métier **n'attend pas**.
- Tout le calcul est **hors de la pile** de la requête métier.
- `AlertsShadowListener` **et** `AlertMatchService` **ne lèvent jamais** (try/catch).
- **Désactivable** à chaud (`growth.alerts.enabled` = OFF → sortie immédiate).
- **Auditable** : chaque match calculé → `growth_alert_audit` + `growth_alert_history`.

## 3. Composants

| Composant | Rôle |
|-----------|------|
| `AlertsShadowListener` | Écoute le bus neutre, double gate, délègue au match engine |
| `AlertMatchService` | Orchestrateur : candidats → consentement → fréquence → planification → écriture shadow |
| `AlertRuleEngineService` | Évaluateur **pur** des règles à base d'attributs de lot |
| `FrequencyCappingService` | Capping par fenêtre (heure/jour/semaine/mois) |
| `AlertSchedulerService` | Calcul de `scheduled_at` (priorité + heures calmes) |
| `AlertConsentService` | Porte de consentement (RGPD canal + préférence de canal) |
| `AlertsRulesService` | CRUD des règles utilisateur (`growth_alert_rules`) |
| `AlertsDashboardService` | Agrégats admin (lecture seule) |

## 4. Feature flags (tout OFF par défaut)

| Flag | Défaut | Effet |
|------|--------|-------|
| `growth.enabled` | OFF | Master Growth. OFF → aucun calcul |
| `growth.alerts.enabled` | OFF | Master Smart Alerts. OFF → aucun calcul d'alerte |
| `growth.consent.enabled` | OFF | Requis pour muter le consentement (lecture toujours possible) |
| `growth.externalCalls.enabled` | OFF | **Verrou dur** : aucun envoi réel possible |

En PROD : `growth.alerts.enabled` = **OFF** → le listener sort immédiatement, **zéro écriture**.

## 5. Persistance (7 tables `growth_alert_*`, additives, sans FK dure)

Voir `02-Alert-Rules.md` §modèle. DDL idempotent au boot (`growth-alerts.ddl.ts`).

## 6. Livrable

À la fin du sprint, pour chaque événement métier, le moteur sait dire :
**quel utilisateur**, **pourquoi** (règle/raison), **par quel canal**, **quelle priorité**,
**à quelle date** — **sans envoyer** le moindre message. Prépare l'activation progressive
des canaux réels dans les sprints suivants.
