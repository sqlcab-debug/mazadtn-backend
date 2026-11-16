# Phase 5C-PROD — 15 · Emergency Stop (réel)

## Commande (à garder immédiatement disponible)
```
PHASE5C_ALLOW_EXECUTE=1 PHASE5C_ADMIN_TOKEN='<jwt>' \
./run-phase5c-prod.sh --config scripts/phase5c-prod/phase5c-prod.config.json \
  --environment prod --emergency-stop
```
En `environment prod` + `PHASE5C_ALLOW_EXECUTE=1` → **RealFlagDriver** (§9). Sinon (local/tests) → DryRun.

## Effet UNIQUE
1. Scheduler OFF → 2. GET vérifie scheduler OFF → 3. Collector OFF → 4. GET vérifie collector OFF. (Ordre §14.)
Si confirmation OFF impossible → **CRITICAL/UNKNOWN**, exit ≠ 0.

## Garanties
- Idempotent (rappels sûrs).
- Ne touche JAMAIS : ECS, RDS, backend, enchères, login, catalogue, ML. Coupe uniquement la collecte temporelle.
- Aucune suppression de données.
- Pendant un incident : l'opérateur lance cette commande **sans attendre le chat**.
