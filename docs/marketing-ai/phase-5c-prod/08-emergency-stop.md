# Phase 5C-PROD — 08 · Emergency Stop

## Commande
```
./run-phase5c-prod.sh --emergency-stop --run-id <id> --evidence-root <dir>
```
Effet UNIQUE (§76) : `scheduler = OFF`, `collector = OFF`, vérification de l'état effectif OFF, horodatage + raison + évidence. **Rien d'autre.**

## Propriétés
- **Idempotent** (§38) : rappels multiples sûrs, aucun effet de bord, état reste OFF.
- Sépare le **kill-switch temporel** du **rollback applicatif ECS** (§39/§55/§56) : le kill n'implique pas de redéploiement.
- **Aucune suppression de données** (§59) : les snapshots collectés sont conservés.
- Handlers de signaux (SIGINT/SIGTERM, §57/§67) : si un canary est actif, le shutdown invoque le même chemin de kill avant de quitter.

## Preuve (local)
Test : `--emergency-stop` → `KILL-SWITCH: collector OFF + scheduler OFF` + vérif OK. Kill idempotent testé (2 appels → OFF, sans erreur).
