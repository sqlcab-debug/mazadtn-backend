# Phase 5B — 01 · PREPROD Environment

## Preuve non-prod (§3/§4) — mesurée
```
current_database() = mazadtn_test
TimeZone           = UTC
NODE_ENV           = test (≠ production)
host               = conteneur Docker éphémère (localhost:5433)
captured_at type   = timestamp with time zone (timestamptz)
```
Cible **prouvée NON-PROD** : base de test, éphémère, aucune connexion PROD/AWS, aucun secret prod.

## Scheduler / timezone (§43/§44)
- `captured_at` = **timestamptz** → stockage **UTC** en interne, affichage local côté UI. Policy : UTC en base, conversion à l'affichage. Aucune modification d'architecture.
- Bucket = `floor(captured_at_ms / interval)` — indépendant du fuseau d'affichage (calcul sur epoch ms).

## Flags (§7) — état initial prouvé
`growth.temporalCollection.enabled/scheduler/eventDriven/backfill` = **tous OFF** au démarrage. Activés un par un, dans l'ordre (manual → scheduler → event-driven), backfill restant OFF (§45).

## Observabilité / logs disponibles
Logger NestJS (warnings non bloquants), audit `growth_temporal_audit`, events `emitGrowth('temporal.*')`. Aucun payload PII loggé (§38).
