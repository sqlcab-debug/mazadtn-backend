# PREPROD — 01 · Multi-Environment Architecture (§2/§5/§6)

## Principe : EXTEND, pas de duplication (§2)
Le root Terraform étant préfixé par `${var.project_name}-${var.environment}`, on obtient PREPROD **sans dupliquer** l'infra : même code, `environment=preprod`, état isolé, `preprod.tfvars`.

## Contrat d'environnement (§5)
| Dimension | PROD | PREPROD |
|---|---|---|
| Terraform `environment` | `prod` | **`preprod`** |
| `tags.Environment` | `prod` | **`preprod`** |
| `name_prefix` | `mazadtn-prod-*` | **`mazadtn-preprod-*`** |
| `NODE_ENV` (app) | `production`/`prod` | **`preprod`** |
| DB name | `mazadtn` | **`mazadtn_preprod`** |
| Sécurité applicative | durcie | **durcie (identique)** — `isProduction()` inclut preprod |
| `synchronize` TypeORM | false | **false** |

Pas de « stage » ici et « preprod » ailleurs : un seul terme, **`preprod`**, mappé de bout en bout.

## Naming (§6)
Toutes ressources PREPROD reconnaissables via le préfixe `mazadtn-preprod-*` (VPC, RDS, ECS, ALB, logs, SG…). **Aucun** nom PROD modifié.

## Compte / région (§7)
Même compte AWS, même région `eu-west-3` (aucun second compte prouvé). Frontière = **workspace d'état séparé + nommage + réseau isolé + secrets séparés**. Documenté : partage de compte assumé, isolation par ressources/état/réseau.

## Frontières d'isolation (résumé)
- **État** : workspace `preprod` (doc 02).
- **Réseau** : VPC CIDR `10.30.0.0/16` (≠ prod `10.20.0.0/16`) (doc 03).
- **DB** : endpoint/identifier/secret distincts (doc 04, §9).
- **Secrets** : séparés (doc 06, §14).
- **External actions/ML** : OFF (doc 06, §15-18).
