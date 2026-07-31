# G1.1 — 10 · Rollback

> Module **additif** et **gaté OFF** → rollback trivial, sans perte métier.

## 1. Désactivation à chaud (aucun redéploiement)

| Levier | Effet | Où |
|--------|-------|-----|
| `growth.alerts.enabled = false` | Listener sort immédiatement (≤ 5 s, cache flag) | `app_settings` |
| `growth.enabled = false` | Coupe tout le Growth | `app_settings` |
| Kill Switch Growth | Force externalCalls/campaigns/tracking OFF + monitorOnly | `POST /api/admin/growth/governance/kill-switch` (MFA) |

En PROD, `growth.alerts.enabled` est **déjà OFF** : le déploiement G1.1 est inerte.

## 2. Rollback binaire (image N-1)

```bash
python deploy_td.py mazadtn-prod-backend mazadtn-prod-backend f0-release-20260708-1720  # rev 326 (G1.0)
aws ecs wait services-stable --cluster mazadtn-prod-cluster --services mazadtn-prod-backend --region eu-west-3
```
Ou pointer sur la task-def antérieure :
```bash
aws ecs update-service --cluster mazadtn-prod-cluster --service mazadtn-prod-backend \
  --task-definition mazadtn-prod-backend:326 --force-new-deployment --region eu-west-3
```

## 3. Données

Aucune migration destructive. Les 7 tables `growth_alert_*` sont créées par DDL idempotent
et restent **vides** tant que OFF. Un rollback binaire n'altère aucune donnée métier.
Purge éventuelle des données shadow (si le moteur avait été activé en pré-prod) :
```sql
TRUNCATE mazadtn.growth_alert_matches, mazadtn.growth_alert_history,
         mazadtn.growth_alert_frequency, mazadtn.growth_alert_audit;
-- growth_alert_rules = préférences utilisateur : à conserver (ne pas purger).
```

## 4. Suppression du module (dernier recours, code)

100 % additif. Retirer `GrowthAlertsModule` de `app.module.ts` + le bloc
`GROWTH_ALERTS_STATEMENTS` de `migrations.service.ts` restaure l'état pré-G1.1 sans effet
de bord (le métier n'importe rien du module). Le flag `ALERTS` et le getter
`isAlertsEnabled()` sont inertes s'ils restent.

## 5. Vérification post-rollback

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/lots/active          # 200 (métier)
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/me/alerts             # 401 (protégé) ou 404 si module retiré
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/admin/growth/alerts/stats  # 401
```
