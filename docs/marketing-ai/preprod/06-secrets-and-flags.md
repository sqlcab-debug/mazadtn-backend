# PREPROD — 06 · Secrets & Flags (§14-§18)

## Secrets séparés (§14) — jamais copier PROD
Secrets Manager PREPROD dédiés (préfixe `mazadtn-preprod-*`) : `DB_PASSWORD`, `JWT_SECRET` (≥ longueur min — **imposé** car `isProduction()` inclut preprod), autres secrets applicatifs. **INTERDIT** de réutiliser les valeurs PROD.

## Flags PREPROD au déploiement (§15-§18) — externes/ML OFF
| Flag | Valeur | Raison |
|---|---|---|
| `growth.ai.enabled` | **false** | §16 |
| `growth.ai.externalCalls.enabled` | **false** | aucun appel LLM réel |
| `growth.ml.enabled/training/inference/shadow` | **false** | §16 |
| `growth.campaigns.externalExecution.enabled` | **false** | §17 |
| `growth.decisionEngine.autoExecution.enabled` | **false** | aucune action auto |
| `growth.externalCalls.enabled` | **false** | interrupteur maître externe |
| email/SMS/push sending | **OFF** (sink test isolé) | §36 |
| `growth.temporalCollection.enabled/scheduler/eventDriven/backfill` | **false** initialement | §18 (Phase 5C les active progressivement) |

## Aucune dépense externe possible (§15)
Meta/Google/TikTok/LinkedIn/AI/email/SMS : exécution réelle bloquée par flags (défauts OFF) → **0 dépense** garantie même en PREPROD.
