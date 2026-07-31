# G1.1 — 07 · API

> Toutes les mutations : **audit** + **RBAC** ; admin : **MFA**. Aucune route ne déclenche
> d'envoi (shadow). `/api/me/alerts` est **distinct** de `/api/alerts` (module user-alerts,
> alertes email réelles) — aucune collision.

## 1. Utilisateur — `/api/me/alerts` (JWT)

| Méthode | Route | Rôle |
|---------|-------|------|
| GET | `/api/me/alerts` | liste des règles de l'utilisateur |
| GET | `/api/me/alerts/types` | référentiel des types de règles |
| GET | `/api/me/alerts/history` | historique SHADOW des alertes calculées (jamais envoyées) |
| GET | `/api/me/alerts/:id` | détail d'une règle |
| POST | `/api/me/alerts` | créer une règle (`CreateAlertRuleDto`) |
| PATCH | `/api/me/alerts/:id` | modifier une règle (`UpdateAlertRuleDto`) |
| DELETE | `/api/me/alerts/:id` | supprimer une règle |

`CreateAlertRuleDto` : `{ ruleType (∈ types), label?, config?, channel?, priority? }`.
`UpdateAlertRuleDto` : `{ label?, config?, channel?, priority?, isActive? }`.

## 2. Admin — `/api/admin/growth/alerts` (JWT + RolesGuard ADMIN/SUPER_ADMIN)

| Méthode | Route | Notes |
|---------|-------|-------|
| GET | `/api/admin/growth/alerts` | dashboard agrégé (`full()`) |
| GET | `/api/admin/growth/alerts/stats` | stats moteur + overview + par priorité/canal |
| GET | `/api/admin/growth/alerts/matches?limit=` | matches récents |
| GET | `/api/admin/growth/alerts/blocked?limit=` | alertes bloquées/rejetées |
| GET | `/api/admin/growth/alerts/frequencies` | utilisateurs les plus sollicités |
| POST | `/api/admin/growth/alerts/recalculate` | **MFA** — recalcul shadow (idempotent) + audit |

## 3. Sécurité

- User : `JwtAuthGuard` — un utilisateur ne voit/modifie **que ses** règles (`user_id` du token).
- Admin : `JwtAuthGuard + RolesGuard` ; `recalculate` ajoute `MfaEnforcementGuard`.
- Toute mutation de règle → `growth_alert_audit` ; `recalculate` → `growth_governance_audit`.

## 4. Exemple

```http
POST /api/me/alerts
Authorization: Bearer <jwt>
{ "ruleType": "keyword", "label": "Voitures Peugeot", "config": { "keyword": "peugeot" },
  "channel": "email", "priority": "P1" }
```
Crée une règle. Lorsqu'un lot correspondant est activé **et** que le moteur est ON,
un **match shadow** est calculé (jamais envoyé) et visible dans `/api/me/alerts/history`.
