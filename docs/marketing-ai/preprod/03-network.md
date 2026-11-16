# PREPROD — 03 · Network (§8/§9/§27/§28)

## Stratégie : VPC séparé PREPROD (isolation forte, §8)
- VPC CIDR **`10.30.0.0/16`** (≠ PROD `10.20.0.0/16`) → aucune connectivité réseau croisée.
- Public subnets `10.30.1.0/24`, `10.30.2.0/24` ; private `10.30.10.0/24`, `10.30.11.0/24` (2 AZ).
- Route tables / SG dédiés (préfixe `mazadtn-preprod-*`).

## Pas de connectivité DB PROD (§9)
- RDS PREPROD = **endpoint / identifier / secret / security group distincts**. Le SG backend PREPROD n'autorise QUE le SG RDS PREPROD. Le backend PREPROD ne peut donc **pas** joindre la DB PROD.

## NAT (coût — §44)
NAT Gateway ≈ le plus gros poste. Pour PREPROD, deux options :
1. **Sans NAT** : tâches ECS en subnet public + SG stricts + VPC endpoints (ECR/Logs/Secrets) → coût quasi nul, suffisant pour la certification.
2. **1 seule NAT** (pas 2) si sortie internet privée requise.
Recommandé PREPROD : **option 1** (ou 1 NAT), documenté dans `09-cost-estimate.md`.

## DNS (§27) — étape MANUELLE par défaut
Zone/permissions Route53 non confirmées dans cette session → **ne pas** créer de DNS automatiquement. Enregistrements PREPROD (`preprod-api`, `admin-preprod`) à ajouter **manuellement** de façon ADDITIVE, sans jamais toucher `mazadtn.com`/`www`/`admin` PROD.

## TLS (§28)
HTTPS obligatoire via **ACM** (certificat PREPROD dédié). Pas d'auto-signé.
