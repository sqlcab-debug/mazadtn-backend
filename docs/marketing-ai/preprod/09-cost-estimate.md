# PREPROD — 09 · Cost Estimate (§43/§44)

> Estimation **approximative**, eu-west-3, PREPROD minimal, 24/7. Pas de précision artificielle (§43). À confirmer avec l'AWS Pricing Calculator.

| Poste | Config PREPROD | ~ $/mois |
|---|---|---|
| RDS | db.t3.micro, 20 GB gp3, single-AZ, backups 7 j | **15–18** |
| ECS Fargate — backend | 0,5 vCPU / 1 GB, 1 tâche 24/7 | **~20** |
| ECS Fargate — admin | 0,25 vCPU / 0,5 GB, 1 tâche 24/7 | **~10** |
| ALB | 1 ALB + LCU faibles | **16–20** |
| **NAT Gateway** | **si utilisé** (1×) | **~32 + data** |
| CloudWatch | logs + métriques (rétention 14 j) | **3–5** |
| ACM / Route53 | cert gratuit + 0,50 $/zone | **~0,5** |
| CloudFront | **non créé** (§29) | 0 |
| **TOTAL avec NAT** | | **~95–115** |
| **TOTAL sans NAT** (option subnet public + VPC endpoints) | | **~65–75** |

## Optimisation (§44)
- **Plus gros postes** : NAT Gateway, ALB, RDS.
- **NAT** : l'éviter en PREPROD (tâches en subnet public + SG stricts + VPC endpoints ECR/Logs/Secrets) → économie ~32 $/mois. Alternative : 1 seule NAT (pas 2).
- **frontend/www** non déployé pour Phase 5C → ~10 $/mois économisés.
- Éteindre PREPROD hors campagnes de test (desired_count=0) réduit encore ECS.

Ces valeurs ne dégradent pas l'architecture de certification (RDS managé + backend persistant + scheduler réel + observabilité conservés).
