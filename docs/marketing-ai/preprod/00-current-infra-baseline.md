# PREPROD — 00 · Current Infra Baseline (§1)

## Inventaire FACTUEL de l'IaC PROD (`infrastructure/terraform/`)
- **Fichiers** : flat root — `acm.tf, alb.tf, cloudfront.tf, cloudfront_function.tf, cloudwatch.tf, ecr.tf, ecs.tf, iam.tf, main.tf, outputs.tf, rds.tf, route53.tf, s3.tf, secrets.tf, security_groups.tf, variables.tf, versions.tf`.
- **Environnement** : `variable "environment"` défaut **`prod`** ; `tags.Environment = "prod"`. Un seul environnement provisionné.
- **Nommage** : `local.name_prefix = "${var.project_name}-${var.environment}"` (`main.tf:45`) → **toutes** les ressources sont préfixées `mazadtn-prod-*`. IaC **déjà entièrement paramétrée par `environment`**.
- **State** : **LOCAL** (`terraform.tfstate` présent ; `backend "s3"` **commenté** dans `versions.tf`). Workspace `default`.
- **Région** : `eu-west-3`. **Providers** : AWS (+ `us-east-1` pour ACM CloudFront).
- **RDS** : `identifier = mazadtn-${env}-postgres`, PostgreSQL 15.17, `instance_class = var.db_instance_class` (t3.micro), `multi_az=false`, `deletion_protection=var…(true)`, `backup_retention=var…`.
- **Compute** : ECS/Fargate (backend/admin/frontend), ALB, CloudFront, WAF, ECR, CloudWatch, Route53, ACM, Secrets Manager.

## Conclusion (§1/§2)
Aucun refactor massif nécessaire : le root est réutilisable tel quel pour PREPROD via `environment=preprod` + **état isolé** + var-file. **EXTEND** (réutilisation du root paramétré), pas de duplication.

## Outillage disponible dans CETTE session
- **terraform : NON installé** ; **credentials AWS : absents** → `fmt/validate/plan/apply` **NON exécutables ici** (honnêtement NOT_RUN). L'utilisateur les exécutera dans son environnement.
- `apply` **non autorisé** dans ce workflow → **STOP au plan** (§45).
