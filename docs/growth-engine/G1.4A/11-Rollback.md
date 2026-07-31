# G1.4A — 11 · Rollback

> Module **additif** et **tout OFF** → rollback immédiat par feature flag. Rollback
> **automatique** des expériences via guard rails.

## 1. Désactivation à chaud (aucun redéploiement)

| Levier | Effet | Où |
|--------|-------|-----|
| `growth.experiments.enabled = false` | Décisions = control (≤ 5 s) ; cron inerte | `app_settings` |
| `growth.enabled = false` | Coupe tout le Growth | `app_settings` |
| `POST .../:id/pause` | Suspend une expérience (sujets → control) | API (MFA) |
| `POST .../:id/rollback` | Repli control d'une expérience | API (MFA) |
| Guard rail franchi | **Rollback automatique** | cron / evaluate |

En PROD, **tout OFF** : le déploiement G1.4A est inerte, aucune expérience active.

## 2. Rollback binaire (image N-1)

```bash
python deploy_td.py mazadtn-prod-backend mazadtn-prod-backend f0-release-20260709-1037  # rev 331 (G1.4)
aws ecs wait services-stable --cluster mazadtn-prod-cluster --services mazadtn-prod-backend --region eu-west-3
```
Ou :
```bash
aws ecs update-service --cluster mazadtn-prod-cluster --service mazadtn-prod-backend \
  --task-definition mazadtn-prod-backend:331 --force-new-deployment --region eu-west-3
```

## 3. Données

Aucune migration destructive. Les 8 tables `growth_experiment(s)_*` sont créées par DDL
idempotent et restent **vides** tant que OFF. Purge éventuelle :
```sql
TRUNCATE mazadtn.growth_experiment_assignments, mazadtn.growth_experiment_metrics,
         mazadtn.growth_experiment_history, mazadtn.growth_experiment_audit;
-- growth_experiments / _variants / _audiences / _guardrails : définitions à conserver.
```

## 4. Suppression du module (dernier recours, code)

100 % additif. Retirer `GrowthExperimentsModule` de `app.module.ts` + le bloc
`GROWTH_EXPERIMENTS_STATEMENTS` de `migrations.service.ts` restaure l'état pré-G1.4A sans
effet de bord (aucun consommateur n'est câblé). Le flag `EXPERIMENTS` et le getter
`isExperimentsEnabled()` restent inertes.

## 5. Vérification post-rollback

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/lots/active                      # 200 (métier)
curl -s -o /dev/null -w "%{http_code}\n" "https://api.mazadtn.com/api/growth/feature/x"               # 200 {control} ou 404 si retiré
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/admin/growth/experiments         # 401
```
