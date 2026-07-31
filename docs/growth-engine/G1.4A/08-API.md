# G1.4A — 08 · API

> Admin : CRUD + cycle de vie (RBAC + MFA + audit). Consommateurs : décision de feature.

## 1. Admin — `/api/admin/growth/experiments` (JWT + RolesGuard ADMIN/SUPER_ADMIN)

| Méthode | Route | Notes |
|---------|-------|-------|
| GET | `/api/admin/growth/experiments` | liste |
| GET | `/api/admin/growth/experiments/dashboard` | vue agrégée |
| POST | `/api/admin/growth/experiments` | **MFA** — créer (draft) + variantes/audiences/guardrails |
| PATCH | `/api/admin/growth/experiments/:id` | **MFA** — name/description/traffic |
| POST | `/api/admin/growth/experiments/:id/start-shadow` | **MFA** — → running (shadow) |
| POST | `/api/admin/growth/experiments/:id/pause` | **MFA** — → paused |
| POST | `/api/admin/growth/experiments/:id/rollback` | **MFA** — repli control |
| POST | `/api/admin/growth/experiments/:id/evaluate-guardrails` | **MFA** — métriques + guard rails |
| GET | `/api/admin/growth/experiments/:id/results` | métriques + répartition |
| GET | `/api/admin/growth/experiments/:id` | détail |

## 2. Consommateurs — `/api/growth/feature/:key`

| Méthode | Route | Accès |
|---------|-------|-------|
| GET | `/api/growth/feature/:key` | **Public** — décision de feature (perso si JWT, sinon anonyme) |

Réponse :
```json
{ "feature": "homepage_reco", "enabled": false, "variant": "control",
  "experimentKey": null, "reason": "platform_off", "shadow": true }
```
Query optionnelle : `?anonId=&country=&language=&device=&region=`. Jamais d'`userId` accepté
depuis la requête (déterminé par le JWT).

> Les **modules backend** consommeront plutôt `FeatureDecisionService` par **injection**
> (`decide(feature, ctx)` / `isEnabled(feature, ctx)`) — l'endpoint HTTP est le contrat pour
> les clients externes/frontend.

## 3. Sécurité

- Admin : `JwtAuthGuard + RolesGuard` ; mutations `+ MfaEnforcementGuard`.
- Toute mutation → `growth_governance_audit` + `growth_experiment_audit`.
- `/api/growth/feature/:key` : public mais **inerte** tant que la plateforme est OFF
  (renvoie `control`).

## 4. Validation

`CreateExperimentDto` : `key/name/featureKey` requis, `trafficPercent ∈ [0,100]`, audiences
∈ liste blanche, variantes validées (`class-validator`).
