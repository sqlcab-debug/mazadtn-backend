# G1.2A — 11 · Rollback

> Module **additif** et **gaté OFF** → rollback trivial, sans perte métier.

## 1. Désactivation à chaud (aucun redéploiement)

| Levier | Effet | Où |
|--------|-------|-----|
| `growth.interests.enabled = false` | Listener + cron inertes (≤ 5 s) | `app_settings` |
| `growth.enabled = false` | Coupe tout le Growth | `app_settings` |
| Kill Switch Growth | Force externalCalls/campaigns/tracking OFF + monitorOnly | `POST /api/admin/growth/governance/kill-switch` (MFA) |

En PROD, `growth.interests.enabled` est **déjà OFF** : le déploiement G1.2A est inerte.

## 2. Rollback binaire (image N-1)

```bash
python deploy_td.py mazadtn-prod-backend mazadtn-prod-backend f0-release-20260708-1758  # rev 327 (G1.1)
aws ecs wait services-stable --cluster mazadtn-prod-cluster --services mazadtn-prod-backend --region eu-west-3
```
Ou pointer sur la task-def antérieure :
```bash
aws ecs update-service --cluster mazadtn-prod-cluster --service mazadtn-prod-backend \
  --task-definition mazadtn-prod-backend:327 --force-new-deployment --region eu-west-3
```

## 3. Données

Aucune migration destructive. Les 7 tables `growth_interest_*` sont créées par DDL idempotent
et restent **vides** tant que OFF. Un rollback binaire n'altère aucune donnée métier.
Purge éventuelle des données shadow (si le moteur avait été activé en pré-prod) :
```sql
TRUNCATE mazadtn.growth_interest_profiles, mazadtn.growth_interest_scores,
         mazadtn.growth_interest_events, mazadtn.growth_interest_history,
         mazadtn.growth_interest_snapshots, mazadtn.growth_interest_audit;
DELETE FROM mazadtn.growth_user_segments WHERE segment_key LIKE 'interest.%';
-- growth_interest_weights = configuration : à conserver.
```

## 4. Suppression du module (dernier recours, code)

100 % additif. Retirer `GrowthInterestsModule` de `app.module.ts` + le bloc
`GROWTH_INTERESTS_STATEMENTS` de `migrations.service.ts` restaure l'état pré-G1.2A sans effet
de bord (le métier n'importe rien du module). Le flag `INTERESTS` et le getter
`isInterestsEnabled()` restent inertes.

## 5. Vérification post-rollback

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/lots/active                 # 200 (métier)
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/me/interests                # 401 ou 404 si retiré
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/admin/growth/interests/stats # 401
```
