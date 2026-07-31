# G1.4 — 11 · Rollback

> Module **additif** et **gaté OFF** → rollback immédiat par feature flag.

## 1. Désactivation à chaud (aucun redéploiement)

| Levier | Effet | Où |
|--------|-------|-----|
| `growth.seoEngine.enabled = false` | `recalculate`/`replay` → `disabled` (≤ 5 s) | `app_settings` |
| `growth.enabled = false` | Coupe tout le Growth | `app_settings` |
| Kill Switch Growth | Force externalCalls/campaigns/tracking OFF + monitorOnly | `POST /api/admin/growth/governance/kill-switch` (MFA) |

En PROD, `growth.seoEngine.enabled` est **déjà OFF** : le déploiement G1.4 est inerte. Le
sitemap live (`modules/sitemap`) n'a jamais été modifié.

## 2. Rollback binaire (image N-1)

```bash
python deploy_td.py mazadtn-prod-backend mazadtn-prod-backend f0-release-20260709-1011  # rev 330 (G1.3)
aws ecs wait services-stable --cluster mazadtn-prod-cluster --services mazadtn-prod-backend --region eu-west-3
```
Ou :
```bash
aws ecs update-service --cluster mazadtn-prod-cluster --service mazadtn-prod-backend \
  --task-definition mazadtn-prod-backend:330 --force-new-deployment --region eu-west-3
```

## 3. Données

Aucune migration destructive. Les 8 tables `growth_seo_*` sont créées par DDL idempotent et
restent **vides** tant que OFF. Purge éventuelle des données shadow :
```sql
TRUNCATE mazadtn.growth_seo_pages, mazadtn.growth_seo_keywords, mazadtn.growth_seo_scores,
         mazadtn.growth_seo_history, mazadtn.growth_seo_sitemaps, mazadtn.growth_seo_audit;
-- growth_seo_weights = configuration ; growth_seo_redirects = règles : à conserver.
```

## 4. Suppression du module (dernier recours, code)

100 % additif. Retirer `GrowthSeoModule` de `app.module.ts` + le bloc
`GROWTH_SEO_STATEMENTS` de `migrations.service.ts` restaure l'état pré-G1.4 sans effet de
bord (le métier et le SEO live n'importent rien du module). Le flag `SEO_ENGINE` et le getter
`isSeoEngineEnabled()` restent inertes.

## 5. Vérification post-rollback

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/lots/active                 # 200 (métier)
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/sitemap.xml                 # 200 (SEO live intact)
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/admin/growth/seo            # 401 ou 404 si retiré
```
