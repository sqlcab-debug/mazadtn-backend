# G1.2A — 06 · API

> Aucune nouvelle UI imposée : simple **exposition en lecture** du profil. Mutations admin :
> **audit + RBAC + MFA**. Aucune route ne modifie de donnée métier ni ne déclenche d'envoi.

## 1. Utilisateur — `/api/me/interests` (JWT)

| Méthode | Route | Rôle |
|---------|-------|------|
| GET | `/api/me/interests` | profil d'intérêt de l'utilisateur (profil + scores) — **ses propres** données |

## 2. Admin — `/api/admin/growth/interests` (JWT + RolesGuard ADMIN/SUPER_ADMIN)

| Méthode | Route | Notes |
|---------|-------|-------|
| GET | `/api/admin/growth/interests` | dashboard agrégé (`full()`) |
| GET | `/api/admin/growth/interests/stats` | stats moteur + overview |
| GET | `/api/admin/growth/interests/heatmap` | heatmap catégorie × région |
| GET | `/api/admin/growth/interests/evolution?days=` | évolution des signaux |
| GET | `/api/admin/growth/interests/segments` | segments générés |
| GET | `/api/admin/growth/interests/stale` | profils obsolètes |
| GET | `/api/admin/growth/interests/without-profile` | utilisateurs sans profil |
| GET | `/api/admin/growth/interests/weights` | poids configurables |
| POST | `/api/admin/growth/interests/recalculate` | **MFA** — recalcul global (shadow, idempotent) + audit |
| POST | `/api/admin/growth/interests/:userId/recalculate` | **MFA** — recalcul d'un utilisateur + audit |
| GET | `/api/admin/growth/interests/:userId` | profil d'intérêt d'un utilisateur |

> Ordre des routes : les routes spécifiques (`stats`, `heatmap`, …) sont déclarées **avant**
> `:userId` pour une résolution correcte.

## 3. Sécurité

- User : `JwtAuthGuard` — accès **uniquement** à son propre profil (`user_id` du token).
- Admin : `JwtAuthGuard + RolesGuard` ; recalculs `+ MfaEnforcementGuard`.
- Mutations (recalcul) → `growth_governance_audit` (traçabilité).

## 4. Exemple

```http
GET /api/me/interests
Authorization: Bearer <jwt>
→ { "profile": { "top_category": "...", "budget_band": "5k-20k", "activity_level": "medium",
                 "segments": ["interest.occasional_buyer"], ... },
    "scores": [ { "dimension": "category", "key": "...", "score_0_100": 72 }, ... ] }
```

Le profil est **calculé en arrière-plan** (shadow) — l'appel ne déclenche aucun calcul ni envoi.
