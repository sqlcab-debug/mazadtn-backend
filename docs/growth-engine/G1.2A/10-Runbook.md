# G1.2A — 10 · Runbook opérationnel

> État par défaut : **OFF** (aucun calcul de profil, aucun sweep, aucun envoi).

## 1. État nominal (PROD)

- Image backend `f0-release-20260709-0912` (task-def `mazadtn-prod-backend:328`).
- `growth.enabled = OFF`, `growth.interests.enabled = OFF`.
- 7 tables `growth_interest_*` créées (DDL idempotent au boot), poids **seedés**, tables vides.
- Listener + cron **inertes** → zéro calcul, zéro écriture. Aucun impact perf.

## 2. Activation shadow progressive (pré-prod d'abord)

1. Pré-prod : `growth.enabled = true` **et** `growth.interests.enabled = true`.
2. Générer du trafic métier (inscription, enchères, paiements, alertes).
3. Vérifier `GET /api/admin/growth/interests/stats` :
   - `engine.events` / `overview.profiles` augmentent ;
   - `engine.errors` reste à 0.
4. Vérifier la latence API (p95) : impact attendu **nul** (listener non attendu).
5. `POST /api/admin/growth/interests/recalculate` (MFA) pour reconstruire depuis le journal.
6. Inspecter un profil : `GET /api/admin/growth/interests/:userId`.
7. Vérifier la décroissance : attendre le sweep (03:20 UTC) ou observer la baisse des scores
   anciens après recalcul.

## 3. Commandes utiles

```bash
aws ecs describe-services --cluster mazadtn-prod-cluster --services mazadtn-prod-backend \
  --region eu-west-3 --query "services[0].taskDefinition"

aws logs tail /ecs/mazadtn-prod-backend --region eu-west-3 --since 15m --filter-pattern "InterestScore"
aws logs tail /ecs/mazadtn-prod-backend --region eu-west-3 --since 15m --filter-pattern "InterestsCron"

curl -s https://api.mazadtn.com/api/admin/growth/interests/stats -H "Authorization: Bearer <token>"
```

## 4. Configuration des poids (sans redéploiement)

```sql
-- Renforcer le signal « paiement confirmé »
UPDATE mazadtn.growth_interest_weights SET weight = 12 WHERE key = 'signal.payment.completed';
-- Accélérer la décroissance (demi-vie 90 j)
UPDATE mazadtn.growth_interest_weights SET weight = 90 WHERE key = 'decay.halfLifeDays';
```
Effet en ≤ 5 s (cache `WeightsService`). `POST .../recalculate` pour réappliquer au passé.

## 5. Diagnostic

| Symptôme | Cause probable | Action |
|----------|----------------|--------|
| `engine.events` = 0 (interests ON) | flag non propagé / trafic nul | attendre 5 s ; générer un événement |
| Beaucoup de profils sans scores catalogue | événements sans lot / lots sans catégorie | normal pour onboarding ; vérifier `lots` |
| Scores figés | sweep non exécuté / demi-vie très longue | vérifier cron + `decay.halfLifeDays` |
| `engine.errors` > 0 | requête contexte/écriture en échec | `aws logs tail … InterestScore` |
| Segments vides | profils trop récents / seuils | vérifier `growth_interest_scores` |

## 6. Incident → coupure immédiate

1. `growth.interests.enabled = false` (app_settings) → inerte en ≤ 5 s, ou
2. `growth.enabled = false` (coupe tout le Growth), ou
3. Rollback image N-1 (cf. `11-Rollback.md`).

Aucune de ces actions n'affecte le métier.

## 7. Garde-fous permanents

- Le métier n'importe **rien** du module (couplage impossible).
- Listener / score / cron **ne lèvent jamais**.
- Aucune IA générative, aucun appel externe, lecture seule du métier.
