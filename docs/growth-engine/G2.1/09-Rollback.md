# G2.1 — 09 · Rollback

> Ajout 100 % additif, gaté OFF, site public non touché → rollback simple et sûr.

## 1. Désactivation à chaud (aucun redéploiement)

| Levier | Effet | Où |
|--------|-------|-----|
| `growth.placements.enabled = false` | Tout placement → `disabled` (≤ 5 s) | `app_settings` |
| `growth.enabled = false` | Coupe tout le Growth | `app_settings` |
| Feature en control (FeatureDecision) | Placement disabled | expériences G1.4A |

En PROD, `growth.placements.enabled` est **déjà OFF** → aucun affichage.

## 2. Rollback binaire

**Backend** :
```bash
python deploy_td.py mazadtn-prod-backend mazadtn-prod-backend f0-release-20260709-1105  # rev 332 (G1.4A)
aws ecs wait services-stable --cluster mazadtn-prod-cluster --services mazadtn-prod-backend --region eu-west-3
```
**Admin** :
```bash
python deploy_td.py mazadtn-prod-admin mazadtn-prod-admin exploitation-f12c-20260709-1327  # rev 134 (G2.0)
MSYS_NO_PATHCONV=1 aws cloudfront create-invalidation --distribution-id E2HYH692MTPULH --paths "/index.html" "/admin" --region us-east-1
```

## 3. Données

Aucune migration destructive. Les 5 tables `growth_placement(s)_*` restent vides tant que OFF.
Purge éventuelle (shadow) :
```sql
TRUNCATE mazadtn.growth_placement_slots, mazadtn.growth_placement_history, mazadtn.growth_placement_audit;
-- growth_placements (définitions) / growth_placement_rules : à conserver.
```

## 4. Suppression code

Additif : retirer `GrowthPlacementsModule` (app.module) + le bloc DDL (migrations.service) +
l'entrée `growth-placements` (AdminSidebar + AdminContentPanel) + les composants
`src/components/growth/`. Restaure l'état pré-G2.1.

## 5. Site public

**Jamais modifié** en G2.1 (composants non montés, www non redéployé). Aucun rollback public
nécessaire.

## 6. Vérification post-rollback

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/lots/active                    # 200
curl -s https://api.mazadtn.com/api/growth/placements/homepage | grep -o '"disabled":true' | head -1  # présent
curl -s -o /dev/null -w "%{http_code}\n" https://www.mazadtn.com/                                    # 200 intact
```
