# PV 2.0 — Plan de ROLLBACK (déploiement futur)

Cible de repli : **`mazadtn-prod-backend:431`** (task def active actuelle, INCHANGÉE,
image `dunning-20260727-163652` + patch runtime). Toujours enregistrée dans ECS.

## Déclencheurs de rollback immédiat
Tâches non saines · health check ALB en échec · 5xx persistants · template introuvable ·
ancien template généré · document incomplet · Chromium/Puppeteer bloquant · arabe absent ·
QR/signature/hash invalides · vérification d'intégrité KO · régression autres documents ·
**huissier verrouillé par 428 MFA** · crash/boucle de redémarrage.

## Commande de rollback (AWS CLI)
```bash
aws ecs update-service \
  --cluster mazadtn-prod-cluster \
  --service mazadtn-prod-backend \
  --task-definition mazadtn-prod-backend:431 \
  --force-new-deployment \
  --region eu-west-3
```

## Procédure console
ECS → cluster `mazadtn-prod-cluster` → service `mazadtn-prod-backend` → Update →
Revision `431` → Force new deployment → Update.

## Vérifications post-rollback
```bash
# 1) Déploiement PRIMARY = :431, rollout COMPLETED
aws ecs describe-services --cluster mazadtn-prod-cluster --services mazadtn-prod-backend \
  --query 'services[0].deployments[].{td:taskDefinition,state:rolloutState,running:runningCount}' --output table
# 2) Cibles ALB saines
aws elbv2 describe-target-health \
  --target-group-arn arn:aws:elasticloadbalancing:eu-west-3:814383264208:targetgroup/mazadtn-prod-backend-tg/151db0528244430f \
  --query 'TargetHealthDescriptions[].TargetHealth.State' --output text
# 3) Santé applicative
curl -fsS https://api.mazadtn.com/api/health
```

## Notes
- Le **circuit breaker ECS est déjà actif** (`rollback:true`) : un déploiement candidat
  qui échoue au health check revient AUTOMATIQUEMENT à :431 (comportement observé sur td433/td434).
- Stabilisation observée lors des rollbacks précédents : ~2–4 min.
- Déclencheur humain autorisé : responsable MazadTN (Oussama Miladi) / admin plateforme.
- Aucune migration de schéma → rollback sans risque de données.
