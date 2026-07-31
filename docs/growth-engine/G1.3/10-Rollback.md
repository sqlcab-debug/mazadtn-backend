# G1.3 — 10 · Rollback

> Module **additif** et **tout OFF** → rollback immédiat par feature flag.

## 1. Rollback immédiat (aucun redéploiement)

| Levier | Effet | Où |
|--------|-------|-----|
| `growth.recommendations.activation.enabled = false` | **Tous** les consommateurs inertes (≤ 5 s) | `app_settings` |
| `growth.recommendations.alerts.enabled = false` | Coupe la consommation Smart Alerts | `app_settings` |
| `growth.recommendations.homepage.enabled = false` | Coupe la Homepage shadow | `app_settings` |
| `growth.recommendations.exposure.enabled = false` | Stoppe la journalisation d'expositions | `app_settings` |
| `growth.recommendations.enabled = false` | Coupe le Recommendation Core | `app_settings` |
| `growth.enabled = false` | Coupe tout le Growth | `app_settings` |

En PROD, **tous OFF** par défaut : le déploiement G1.3 est inerte.

## 2. Rollback binaire (image N-1)

```bash
python deploy_td.py mazadtn-prod-backend mazadtn-prod-backend f0-release-20260709-0938  # rev 329 (G1.2B)
aws ecs wait services-stable --cluster mazadtn-prod-cluster --services mazadtn-prod-backend --region eu-west-3
```
Ou :
```bash
aws ecs update-service --cluster mazadtn-prod-cluster --service mazadtn-prod-backend \
  --task-definition mazadtn-prod-backend:329 --force-new-deployment --region eu-west-3
```

## 3. Données

Aucune migration destructive. Les 5 tables `growth_recommendation_*` (activation) sont
créées par DDL idempotent et restent **vides** tant que OFF. Purge éventuelle des données
shadow :
```sql
TRUNCATE mazadtn.growth_recommendation_exposures, mazadtn.growth_recommendation_decisions,
         mazadtn.growth_recommendation_feedback, mazadtn.growth_recommendation_activation_audit,
         mazadtn.growth_recommendation_quality_metrics;
```

## 4. Suppression du module (dernier recours, code)

100 % additif. Retirer :
- `GrowthRecommendationsActivationModule` de `app.module.ts`,
- le bloc `GROWTH_RECO_ACTIVATION_STATEMENTS` de `migrations.service.ts`,
- l'émission `emitGrowthChannel(...)` + le param `@Optional() eventEmitter` de
  `AlertMatchService` (retour à l'état G1.1 exact),
- l'export + `recommendAnonymous` de la reco (optionnel — inertes sinon).

Restaure l'état pré-G1.3 sans effet de bord (le métier n'importe rien du module).

## 5. Vérification post-rollback

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/lots/active                              # 200
curl -s -o /dev/null -w "%{http_code}\n" "https://api.mazadtn.com/api/growth/recommendations/homepage-shadow" # 200 {disabled} ou 404 si retiré
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/admin/growth/recommendations/activation/overview # 401
```
