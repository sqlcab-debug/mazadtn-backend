# G1.2B — 05 · API

> Aucune UI imposée : simple **exposition en lecture** des recommandations. Mutations admin :
> **audit + RBAC + MFA**. Aucune route ne modifie de donnée métier ni ne déclenche d'envoi.

## 1. Utilisateur — `/api/me/recommendations` (JWT)

| Méthode | Route | Rôle |
|---------|-------|------|
| GET | `/api/me/recommendations` | meilleures recommandations (lots) — SES données |
| GET | `/api/me/recommendations/lots` | recommandations de lots |
| GET | `/api/me/recommendations/sales` | recommandations de ventes (agrégées) |

Réponse (extrait) :
```json
{ "scope": "lots", "strategy": "heuristic-v1", "count": 20, "fromCache": false, "computeMs": 12,
  "items": [ { "lotId": "...", "saleId": "...", "score": 82,
              "explanation": [ { "component": "category", "label": "Catégorie préférée", "points": 30 }, ... ] } ] }
```
Si le moteur est OFF → `{ "disabled": true, "items": [] }`.

## 2. Admin — `/api/admin/growth/recommendations` (JWT + RolesGuard ADMIN/SUPER_ADMIN)

| Méthode | Route | Notes |
|---------|-------|-------|
| GET | `/api/admin/growth/recommendations` | dashboard agrégé (`full()`) |
| GET | `/api/admin/growth/recommendations/stats` | stats moteur + overview |
| GET | `/api/admin/growth/recommendations/top` | top recommandations |
| GET | `/api/admin/growth/recommendations/heatmap` | heatmap catégorie × région |
| GET | `/api/admin/growth/recommendations/explanations` | échantillon d'explications |
| GET | `/api/admin/growth/recommendations/compute-time` | temps de calcul |
| GET | `/api/admin/growth/recommendations/cache` | cache hit ratio |
| GET | `/api/admin/growth/recommendations/weights` | poids configurables |
| GET | `/api/admin/growth/recommendations/user/:userId` | recommandations d'un utilisateur |
| POST | `/api/admin/growth/recommendations/recalculate` | **MFA** — recalcul global (warm-up) + audit |
| POST | `/api/admin/growth/recommendations/replay` | **MFA** — replay reproductible `{userId,scope}` + audit |

> Les routes spécifiques sont déclarées **avant** `user/:userId`.

## 3. Sécurité

- User : `JwtAuthGuard` — accès **uniquement** à ses propres recommandations (`user_id` du token).
- Admin : `JwtAuthGuard + RolesGuard` ; `recalculate`/`replay` `+ MfaEnforcementGuard`.
- Mutations → `growth_governance_audit` + `growth_recommendation_audit`.

## 4. Consommation par les futurs modules

Smart Alerts, Homepage, CRM, SEO, IA, Product Feed, Emails, Notifications appelleront ces
endpoints (ou le `RecommendationService` en interne) **au lieu** de recalculer leurs propres
scores — garantissant une source unique et cohérente.
