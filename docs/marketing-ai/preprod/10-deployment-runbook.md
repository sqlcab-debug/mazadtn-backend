# PREPROD — 10 · Deployment Runbook (§39-§56)

> **NON exécuté ici** (terraform absent + pas de creds AWS + apply non autorisé). Procédure pour l'exécutant, avec ses outils.

## A. Terraform
1. `cd infrastructure/terraform`
2. `terraform fmt` + `terraform validate` (offline).
3. `terraform workspace new preprod` ; `terraform workspace select preprod` (§4 — état isolé).
4. `terraform plan -var-file=preprod.tfvars` → **vérifier** : Add = N, Change = 0 sur PROD, **Destroy = 0** (§40/§42).
5. **Comparaison PROD (§41)** : `terraform workspace select default` puis `terraform plan` → attendu **No changes**. (Prouve que le refactor/ajout n'introduit aucun drift destructif PROD.)
6. Retour `preprod` ; `terraform apply -var-file=preprod.tfvars` **UNIQUEMENT si autorisé** (§45/§46).

## B. Post-apply (§47/§48)
- Inventorier : VPC/subnets, RDS, ECS, ALB, DNS, logs, secrets.
- Preuve machine-readable : `environment=preprod, db=mazadtn_preprod, service=mazadtn-preprod-backend, account=…, region=eu-west-3, NODE_ENV=preprod`.

## C. Application (§49-§56)
- Backend PREPROD connecte la DB PREPROD ; health OK ; requête simple OK (§49). **Negative test** : prouver qu'il n'utilise pas l'endpoint PROD (§50).
- Appliquer **DDL temporelle** (au boot / migrations), rejouer 2× → **0 erreur** (§51).
- Prouver flags OFF : collector/scheduler/eventDriven/backfill/ML/external campaign = **OFF** (§52).
- Login admin + **MFA** sans modifier l'auth (§53). UI temporelle affiche `NOT_STARTED` (attendu, §54).
- Health backend/frontend/DB/admin (§55). Smoke métier : catalogue/lot/favori/login/bid fixture/admin (§56).
- **0 appel externe, 0 dépense** pendant toute la validation (§57).

## D. Preuve NO PROD TOUCH (§58)
Rapporter : PROD terraform changes **0** · PROD DB writes **0** · PROD deploy **0** · PROD DNS changes **0** · PROD secrets used **0**.
