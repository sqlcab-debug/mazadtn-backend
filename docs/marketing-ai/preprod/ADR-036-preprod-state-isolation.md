# ADR-036 — Isolation d'état PREPROD

**Statut** : Accepté (Phase 5C remediation).

## Contexte
L'état PROD est **local**, workspace `default`. Toutes les ressources sont préfixées par `environment`. Appliquer `preprod` dans le même état détruirait/renommerait PROD.

## Décision
Isolation par **workspaces Terraform** : PREPROD dans le workspace `preprod` (état séparé), PROD dans `default`. Le var-file `preprod.tfvars` est **non auto-chargé** (lu seulement via `-var-file`), donc un plan PROD ne le voit pas. À terme : backend S3 + DynamoDB lock avec clés distinctes.

## Conséquences
- Un `apply` PREPROD ne peut pas toucher l'état/ressources PROD.
- Aucun `.tf` de ressource modifié → 0 drift PROD.
- Procédure obligatoire documentée (`PREPROD.md`, doc 02).
