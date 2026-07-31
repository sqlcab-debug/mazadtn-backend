# G2.2 — 06 · Runbook

## 1. État déployé

- **Backend** `mazadtn-prod-backend:334` : télémétrie + seed expérience `homepage_recommended`
  (Draft/0 %). Flag `growth.placements.enabled` **OFF**.
- **Admin** `mazadtn-prod-admin:136` : page **Homepage Perso** (télémétrie/canary).
- **www** `mazadtn-prod-frontend:270` : `<GrowthPlacementSafe>` monté sur Home.jsx.
- Homepage publique **identique** (composant `null`).

## 2. Vérifier l'invisibilité

```bash
# Le placement renvoie disabled → composant null
curl -s https://api.mazadtn.com/api/growth/placements/homepage | grep -o '"disabled":true' | head -1
# Homepage publique inchangée
curl -s -o /dev/null -w "%{http_code}\n" https://www.mazadtn.com/
```

## 3. Activer le canary 1 % (rollout réel — AUCUN redéploiement)

Prérequis : `growth.enabled` + `growth.placements.enabled` = ON ; idéalement Reco Core +
Interest Graph actifs (sinon fallback catalogue).

Depuis l'admin (RBAC + MFA) :
1. **Feature Management / Experiments** → expérience `homepage_recommended`.
2. `POST /api/admin/growth/experiments/:id/start-shadow` → `running`.
3. `PATCH /api/admin/growth/experiments/:id { trafficPercent: 1 }`.
4. Observer **Growth → Homepage Perso** : impressions, CTR, latence, fallback.
5. Monter progressivement 1 → 5 → 10 %… sous guard rails.

## 4. Surveiller

- **Growth → Homepage Perso** (CTR / latence / fallback / événements).
- Guard rails de l'expérience (error_rate, latency, ctr) → **rollback automatique** si dépassement.

## 5. Ajuster les guard rails (recommandé avant 1 %)

```sql
INSERT INTO mazadtn.growth_experiment_guardrails (experiment_id, metric_key, threshold, direction, action)
SELECT id, 'error_rate', 0.02, 'above', 'rollback' FROM mazadtn.growth_experiments WHERE key='homepage_recommended';
```

## 6. Commandes

```bash
aws logs tail /ecs/mazadtn-prod-backend --region eu-west-3 --since 15m --filter-pattern "Placement"
curl -s https://api.mazadtn.com/api/admin/growth/placements/homepage -H "Authorization: Bearer <admin>"
```
