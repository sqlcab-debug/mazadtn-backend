# G1.4A — 10 · Runbook opérationnel

> État par défaut : **tout OFF**, **aucune expérimentation active**.

## 1. État nominal (PROD)

- Image backend `f0-release-20260709-1105` (task-def `mazadtn-prod-backend:332`).
- `growth.enabled = OFF`, `growth.experiments.enabled = OFF`.
- 8 tables `growth_experiment(s)_*` créées au boot, vides.
- `GET /api/growth/feature/:key` → `{ enabled:false, variant:'control', reason:'growth_off' }`.
- Cron `ExperimentsCron` inerte. **Aucune expérience running.**

## 2. Créer & lancer une expérience shadow (pré-prod d'abord)

1. `growth.enabled = true` + `growth.experiments.enabled = true`.
2. `POST /api/admin/growth/experiments` (MFA) avec variantes/audiences/traffic/guardrails.
3. `POST /api/admin/growth/experiments/:id/start-shadow` (MFA) → running (shadow).
4. Vérifier la stabilité : appeler `GET /api/growth/feature/<featureKey>` (même sujet →
   même variante). `GET .../:id/results` → répartition.
5. Monter le trafic progressivement : `PATCH .../:id { trafficPercent }` (1→5→10→…).
6. Surveiller : `POST .../:id/evaluate-guardrails` (MFA) ou attendre le cron (5 min).
7. En cas de souci : `POST .../:id/rollback` (ou déclenchement automatique).

> Même « running », **aucun consommateur n'est câblé** en G1.4A → aucun effet visible.

## 3. Commandes utiles

```bash
aws logs tail /ecs/mazadtn-prod-backend --region eu-west-3 --since 15m --filter-pattern "ExperimentsCron"
curl -s "https://api.mazadtn.com/api/growth/feature/homepage_reco"
curl -s https://api.mazadtn.com/api/admin/growth/experiments/dashboard -H "Authorization: Bearer <admin>"
```

## 4. Brancher un consommateur (futur)

Un module injecte `FeatureDecisionService` et remplace un flag binaire par :
```ts
const d = await this.featureDecision.decide('homepage_reco', ctx);
if (d.enabled) { /* variante d.variant */ } else { /* control */ }
```
Aucun autre changement : la plateforme gère audience/rollout/guardrails/rollback.

## 5. Diagnostic

| Symptôme | Cause probable | Action |
|----------|----------------|--------|
| `feature` toujours control | plateforme OFF / aucune expérience running | activer + start-shadow |
| Variante instable | (ne devrait pas) subjectKey non stable | vérifier `userId`/`anonId` fourni |
| Guard rail ne déclenche pas | métriques vides (consommateurs non câblés) | attendu en G1.4A |
| Rollback inattendu | seuil trop strict | ajuster `threshold`/`direction` |

## 6. Incident → coupure immédiate

1. `growth.experiments.enabled = false` → décisions = control (≤ 5 s) ; cron inerte, ou
2. `POST .../:id/pause` ou `/rollback` (expérience ciblée), ou
3. `growth.enabled = false` (coupe tout le Growth), ou
4. Rollback image N-1 (cf. `11-Rollback.md`).

Aucune action n'affecte le métier.

## 7. Garde-fous permanents

- Décisions **déterministes** et **auditables**.
- `FeatureDecisionService` **ne lève jamais** → un consommateur reçoit control en cas d'erreur.
- Aucun appel externe.
