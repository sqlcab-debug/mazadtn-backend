# Phase 4 — 00 · Baseline (avant modification)

**Gate** : GATE 6 — Optimization / ML Readiness
**Branche** : `feat/pv-huissier-content`
**Principe directeur** : GATE 6 ≠ « mettre du ML coûte que coûte ». Objectif = déterminer FACTUELLEMENT si les données permettent un ML utile. `NOT_ML_READY` est un résultat valide.

## Baseline git
- `git status` / `git diff --name-only` capturés avant toute écriture Phase 4 (modifications pré-existantes = livrables GATES 0→5 non commités).
- Aucune opération git destructive (`reset --hard`, `clean -fd`, `checkout .`, `restore .`, stash global, rebase destructif) — INTERDIT.

## Réutilisation (EXTEND BEFORE CREATE)
Aucun second moteur créé. Réutilisés :
- **Rule Engine** (`src/modules/decision-engine/rule-engine.ts`, `evaluate()`, `RULES_ENGINE_VERSION='RULES_V1'`) → **baseline officielle**.
- `DecisionInputs`, `computePriority`, `computeConfidence`, `classifyPhase`, `diagnoseFunnel`.
- `GrowthConfigService` (flags `app_settings`), event bus `emitGrowth`, RBAC `SecurityModule`, pattern DDL `migrations.service.ts`.
- Attribution Phase 0.5 (`growth_visitor_session`, `growth_attribution_touch`), campagnes DRY-RUN Phase 2.

## Données réellement disponibles (schéma `mazadtn`, lecture seule)
| Domaine | Table | Nature |
|---|---|---|
| Ventes | `sales` | statut, dates, soft-delete |
| Lots | `lots` | `view_count`/`bid_count` (**compteurs cumulés, sans série temporelle**), statut, dates |
| Enchères | `bids` | `lot_id`, `bidder_user_id` (agrégé en COUNT DISTINCT — jamais stocké) |
| Inscriptions | `sale_registrations` | comptage par vente |
| Favoris | `lot_favorites` | soft-delete |
| Sessions | `growth_visitor_session` | first-party, `page_views` |
| Attribution | `growth_attribution_touch` | first/last touch (souvent vide) |
| Paiements/commissions | `payments`, `financial_settlement` | **incomplets** (cf. audit facturation) |
| Campagnes | `growth_campaign_plan` | **DRY-RUN uniquement** (aucun spend/impression/clic réel) |

## Biais & limites connus (honnêtes, non estimés)
- **Compteurs cumulés sans historisation** → l'état AS-OF passé d'un lot (vues/enchères à J-7) **n'est pas reconstructible** sans fuite. C'est le blocage structurel majeur (`NO_TEMPORAL_HISTORY`).
- **Attribution** souvent vide (flags OFF) → couverture ≈ N/A/0 %.
- **Financier incomplet** → ROAS/CAC/budget = **N/A** (jamais fabriqués).
- **DRY-RUN** ≠ historique publicitaire réel → Budget/Channel Optimization = NOT_READY par construction.
- Volume global faible (plateforme mono-instance) → sous les seuils ML.

## Sécurité (invariants Phase 4)
External ad publication / auto-approval / auto-scheduling / auto-pause / auto-resume / budget auto / spend / Meta / Google / TikTok / LinkedIn = **0**. Aucun modèle ne peut déclencher une action métier. Tous les flags ML OFF par défaut.
