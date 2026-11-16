# Phase 5 — 00 · Baseline

**Objectif** : construire une couche d'historisation temporelle fiable (COLLECTE / HISTORISE / AGRÈGE / VERSIONNE / CONTRÔLE QUALITÉ) pour lever le blocage `NO_TEMPORAL_HISTORY` du GATE 6. **NE PAS** entraîner de modèle, activer le ML, modifier le Decision Engine, modifier/publier une campagne, dépenser.

## Git (non destructif — §2)
- Branche : `feat/pv-huissier-content`. Gates 0.5→4 commités (`80de3a4` backend, `ec1b38d` frontend). Aucune opération destructive.

## EXTEND BEFORE CREATE (§1) — inspection
- **Aucune** table d'état-lot dans le temps n'existe (seuls des journaux d'événements : `growth_alert_history`, `growth_consent_history`, `growth_tracking_events`). → `NO_TEMPORAL_HISTORY` confirmé.
- Scheduler : `@nestjs/schedule` déjà utilisé (`cron/sales.cron.ts`, `growth-interests/interests.cron.ts`) → réutilisé.
- Réutilisés : `GrowthConfigService` (flags), event bus `emitGrowth`/`growth.domain-event`, RBAC `SecurityModule`, `marketing-readiness` (P1), `ai-input-sanitizer` (P1), `alert-logic` (P3), `ml-readiness` (P4).

## Sources & compteurs (dimensions temporelles manquantes)
| Source | Champ | Sémantique | Historisé ? |
|---|---|---|---|
| `lots.view_count` | vues | **cumulatif** | non (état courant) |
| `lots.bid_count` | enchères | cumulatif | non |
| `bids` | enchérisseurs distincts | cumulatif | horodaté par enchère |
| `sale_registrations` | inscriptions | cumulatif | partiel |
| `lot_favorites` | favoris actifs | point-in-time (soft-delete) | created_at/deleted_at |
| `growth_attribution_touch` | attribution | agrégée | souvent vide |
| `payments`/`financial_settlement` | financier | — | incomplet |

**Dimension manquante** : aucun `captured_at` par lot pour l'état des compteurs → impossible de reconstruire l'AS-OF passé. C'est précisément ce que Phase 5 instaure (en avant, sans fabriquer le passé).

## Sécurité (invariants §0)
ML training/inference/shadow OFF · optimisation auto OFF · campagne auto OFF · ads externes OFF · spend 0 TND. Aucun modèle ne peut déclencher une action.
