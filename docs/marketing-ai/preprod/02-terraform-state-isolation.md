# PREPROD — 02 · Terraform State Isolation (§4)

## Contexte
État PROD = **local**, workspace `default` (`terraform.tfstate`). Appliquer `environment=preprod` dans ce même état **renommerait/détruirait** les ressources PROD (tous les noms changent) → **catastrophe**.

## Décision : workspaces Terraform (isolation forte, ADR-036)
- `terraform workspace new preprod` crée un **état séparé** (`terraform.tfstate.d/preprod/terraform.tfstate`).
- PROD reste dans le workspace `default` (état intact).
- PREPROD s'applique **uniquement** en workspace `preprod` avec `-var-file=preprod.tfvars`.

## Alternative (recommandée à terme)
Backend **S3 + DynamoDB lock** avec **clés distinctes** (`state/prod`, `state/preprod`) — plus robuste que l'état local. `versions.tf` contient déjà un bloc `backend "s3"` commenté ; à activer proprement (migration d'état contrôlée, hors périmètre de cette phase).

## Garde-fou d'application (§3)
`preprod.tfvars` **non auto-chargé** (nom ≠ `*.auto.tfvars`/`terraform.tfvars`) → un plan PROD ne le lit jamais. Procédure complète : `infrastructure/terraform/PREPROD.md`.

## Preuve PROD-safety (dans cette phase)
- **Aucun** fichier `.tf` de ressource modifié → un `terraform plan` PROD (workspace `default`) doit afficher **No changes** dû à cette phase.
- Ajouts = `preprod.tfvars` (inerte sans `-var-file`) + `PREPROD.md` (doc).
