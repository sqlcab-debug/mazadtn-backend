# G1.2B — 09 · Runbook opérationnel

> État par défaut : **OFF** (aucune recommandation calculée, aucune UI, aucun envoi).

## 1. État nominal (PROD)

- Image backend `f0-release-20260709-0938` (task-def `mazadtn-prod-backend:329`).
- `growth.enabled = OFF`, `growth.recommendations.enabled = OFF`.
- 7 tables `growth_recommendation_*` créées (DDL idempotent au boot), poids **seedés**, vides.
- L'API retourne `{ disabled:true, items:[] }` → zéro calcul. Aucun impact perf.

## 2. Activation shadow progressive (pré-prod d'abord)

> Prérequis : l'Interest Graph (G1.2A) doit être actif et peuplé (les recommandations en
> dépendent). Sinon, cold start → scores dominés par popularité/récence/disponibilité.

1. Pré-prod : `growth.enabled` + `growth.interests.enabled` + `growth.recommendations.enabled` = ON.
2. Appeler `GET /api/me/recommendations` (utilisateur peuplé) → vérifier items + explications.
3. `GET /api/admin/growth/recommendations/stats` → `engine.computes`, `cache.hitRatio`,
   `computeTime` cohérents ; `errors` = 0.
4. `POST /api/admin/growth/recommendations/recalculate` (MFA) → warm-up du cache.
5. `POST /api/admin/growth/recommendations/replay {userId}` → `reproducible: true`.
6. Vérifier la latence : le calcul est hors chemin métier → aucun impact sur les API métier.

## 3. Commandes utiles

```bash
aws ecs describe-services --cluster mazadtn-prod-cluster --services mazadtn-prod-backend \
  --region eu-west-3 --query "services[0].taskDefinition"

aws logs tail /ecs/mazadtn-prod-backend --region eu-west-3 --since 15m --filter-pattern "Recommendation"

curl -s https://api.mazadtn.com/api/admin/growth/recommendations/stats -H "Authorization: Bearer <token>"
```

## 4. Configuration des poids (sans redéploiement)

```sql
-- Donner plus d'importance au vendeur, moins à la popularité
UPDATE mazadtn.growth_recommendation_weights SET weight = 18 WHERE key = 'weight.seller';
UPDATE mazadtn.growth_recommendation_weights SET weight = 6  WHERE key = 'weight.popularity';
-- Réduire le TTL du cache à 5 min
UPDATE mazadtn.growth_recommendation_weights SET weight = 300 WHERE key = 'param.cache.ttlSeconds';
```
Effet en ≤ 5 s (cache `WeightsService`). `POST .../recalculate` pour réappliquer.

## 5. Diagnostic

| Symptôme | Cause probable | Action |
|----------|----------------|--------|
| `items` vides (reco ON) | Interest Graph vide / aucun lot actif | activer/peupler G1.2A ; vérifier `lots` actifs |
| Scores tous bas | cold start (peu d'intérêts) | attendre l'accumulation d'événements G1.2A |
| `cache.hitRatio` bas | TTL trop court / trafic dispersé | augmenter `param.cache.ttlSeconds` |
| `computeTime` élevé | `candidates.max` trop grand | réduire `param.candidates.max` |
| `engine.errors` > 0 | requête contexte/écriture en échec | `aws logs tail … Recommendation` |

## 6. Incident → coupure immédiate

1. `growth.recommendations.enabled = false` → API renvoie `disabled` en ≤ 5 s, ou
2. `growth.enabled = false` (coupe tout le Growth), ou
3. Rollback image N-1 (cf. `10-Rollback.md`).

Aucune de ces actions n'affecte le métier.

## 7. Extensibilité ML (future)

Pour brancher un scorer ML : implémenter `RecommendationScorer` (score + explication),
remplacer le binding `RECOMMENDATION_SCORER` dans `GrowthRecommendationsModule`. L'API, les
tables et les consommateurs restent inchangés.
