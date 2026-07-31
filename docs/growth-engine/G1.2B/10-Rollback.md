# G1.2B — 10 · Rollback

> Module **additif** et **gaté OFF** → rollback trivial, sans perte métier.

## 1. Désactivation à chaud (aucun redéploiement)

| Levier | Effet | Où |
|--------|-------|-----|
| `growth.recommendations.enabled = false` | API renvoie `disabled` (≤ 5 s) | `app_settings` |
| `growth.enabled = false` | Coupe tout le Growth | `app_settings` |
| Kill Switch Growth | Force externalCalls/campaigns/tracking OFF + monitorOnly | `POST /api/admin/growth/governance/kill-switch` (MFA) |

En PROD, `growth.recommendations.enabled` est **déjà OFF** : le déploiement G1.2B est inerte.

## 2. Rollback binaire (image N-1)

```bash
python deploy_td.py mazadtn-prod-backend mazadtn-prod-backend f0-release-20260709-0912  # rev 328 (G1.2A)
aws ecs wait services-stable --cluster mazadtn-prod-cluster --services mazadtn-prod-backend --region eu-west-3
```
Ou pointer sur la task-def antérieure :
```bash
aws ecs update-service --cluster mazadtn-prod-cluster --service mazadtn-prod-backend \
  --task-definition mazadtn-prod-backend:328 --force-new-deployment --region eu-west-3
```

## 3. Données

Aucune migration destructive. Les 7 tables `growth_recommendation_*` sont créées par DDL
idempotent et restent **vides** tant que OFF. Rollback binaire = aucune donnée métier
altérée. Purge éventuelle des données shadow :
```sql
TRUNCATE mazadtn.growth_recommendation_scores, mazadtn.growth_recommendation_profiles,
         mazadtn.growth_recommendation_history, mazadtn.growth_recommendation_cache,
         mazadtn.growth_recommendation_snapshots, mazadtn.growth_recommendation_audit;
-- growth_recommendation_weights = configuration : à conserver.
```

## 4. Suppression du module (dernier recours, code)

100 % additif. Retirer `GrowthRecommendationsModule` de `app.module.ts` + le bloc
`GROWTH_RECOMMENDATIONS_STATEMENTS` de `migrations.service.ts` restaure l'état pré-G1.2B
sans effet de bord (le métier n'importe rien du module). Le flag `RECOMMENDATIONS` et le
getter `isRecommendationsEnabled()` restent inertes.

## 5. Vérification post-rollback

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/lots/active                        # 200 (métier)
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/me/recommendations                # 401 ou 404 si retiré
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/admin/growth/recommendations/stats # 401
```
