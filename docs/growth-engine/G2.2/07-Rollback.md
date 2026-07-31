# G2.2 — 07 · Rollback

> Le composant est monté mais **invisible** (canary 0 %). Rollback = plusieurs niveaux,
> instantanés.

## 1. Rollback à chaud (aucun redéploiement)

| Levier | Effet | Où |
|--------|-------|-----|
| Expérience `homepage_recommended` → `paused` / trafic 0 % | Placement `disabled` → composant `null` (≤ 5 s) | admin (MFA) |
| `POST .../experiments/:id/rollback` | Repli control immédiat | admin (MFA) |
| Guard rail franchi | **Rollback automatique** | cron/évaluation |
| `growth.placements.enabled = false` | Tout placement `disabled` | `app_settings` |
| `growth.enabled = false` | Coupe tout le Growth | `app_settings` |

En prod, l'expérience est **Draft / 0 %** → déjà invisible.

## 2. Rollback binaire (image N-1)

**www (public)** :
```bash
python deploy_td.py mazadtn-prod-frontend mazadtn-prod-frontend <tag-www-precedent>
aws ecs wait services-stable --cluster mazadtn-prod-cluster --services mazadtn-prod-frontend --region eu-west-3
MSYS_NO_PATHCONV=1 aws cloudfront create-invalidation --distribution-id E2HYH692MTPULH --paths "/index.html" --region us-east-1
```
**Backend** → `mazadtn-prod-backend:333` · **Admin** → `mazadtn-prod-admin:135` (deploy_td +
invalidation).

## 3. Rollback code (démonter le composant)

Retirer le bloc `<GrowthPlacementSafe placementKey="homepage.recommended" />` de `Home.jsx`
(+ l'import), rebuild www, redeploy. La Homepage revient à l'état pré-G2.2 (identique).

## 4. Données

Aucune migration destructive. Purge télémétrie (shadow) :
```sql
TRUNCATE mazadtn.growth_placement_telemetry;
```
L'expérience seedée (`homepage_recommended`) : conserver (définition) ou
`DELETE FROM mazadtn.growth_experiments WHERE key='homepage_recommended'` (+ cascade manuelle
variants/audiences).

## 5. Vérification post-rollback

```bash
curl -s https://api.mazadtn.com/api/growth/placements/homepage | grep -o '"disabled":true' | head -1
curl -s -o /dev/null -w "%{http_code}\n" https://www.mazadtn.com/   # 200, Homepage identique
```
