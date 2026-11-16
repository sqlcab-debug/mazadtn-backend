# PREPROD — 04 · RDS PREPROD (§10-§13)

## Configuration (via `preprod.tfvars`)
| Paramètre | Valeur PREPROD | Note |
|---|---|---|
| identifier | `mazadtn-preprod-postgres` | isolé |
| engine | PostgreSQL 15.17 | = PROD |
| instance_class | `db.t3.micro` | non surdimensionné (§11) |
| allocated_storage | 20 GB (max 50) | raisonnable |
| **db_name** | **`mazadtn_preprod`** | jamais `mazadtn_prod` (§12) |
| username / password | **secret séparé** | jamais les creds PROD (§14) |
| **backup_retention** | **7 jours** | backups automatiques ACTIVÉS (§13) |
| multi_az | false | HA inutile en PREPROD (§11) |
| deletion_protection | false | PREPROD jetable ; PROD reste true |
| encryption | activé (défaut module) | — |
| private | subnets privés | pas d'accès public |

## Backup avant soak (§13)
Avant le soak Phase 5C, prendre un **snapshot manuel** (`aws rds create-db-snapshot`) → point de restauration. « Éphémère = équivalent » n'est **plus** accepté (env persistant).

## Coût
Voir `09-cost-estimate.md` (RDS t3.micro ≈ 15–18 $/mois eu-west-3).
