# G2.1 — 04 · API

## 1. Consommateurs (public, shadow) — `/api/growth/placements`

| Méthode | Route | Rôle |
|---------|-------|------|
| GET | `/api/growth/placements/homepage` | tous les placements homepage |
| GET | `/api/growth/placements/category/:id` | `category.recommended` |
| GET | `/api/growth/placements/sale/:id` | `sale.related` |
| GET | `/api/growth/placements/search` | `search.recommended` |

Public ; personnalisé si JWT valide (userId + segments), sinon anonyme. Query : `language`,
`device`, `region`, `country`, `anonId`. Réponse : `{ disabled, decision, variant, type,
size, source, items:[{itemType,id,score,reason}] }`. **Flags OFF → `disabled=true`, `items=[]`.**

## 2. Admin — `/api/admin/growth/placements` (JWT + RolesGuard ADMIN/SUPER_ADMIN)

| Méthode | Route | Notes |
|---------|-------|-------|
| GET | `/api/admin/growth/placements` | définitions + dashboard + stats moteur |
| GET | `/api/admin/growth/placements/history` | historique des résolutions |
| GET | `/api/admin/growth/placements/preview?key=` | aperçu shadow (résolution anonyme) |
| POST | `/api/admin/growth/placements/recalculate` | **MFA** — résout tous les placements (shadow) + audit |

## 3. Sécurité

- Public : `@Public()` + décodage best-effort du JWT (jamais d'userId depuis la requête).
- Admin : `JwtAuthGuard + RolesGuard` ; `recalculate` `+ MfaEnforcementGuard` + audit
  (`growth_governance_audit`).

## 4. Contrat consommateur unique

Le frontend n'appelle **jamais** le Recommendation Core : il appelle le Placement Engine
(`/growth/placements/*`) ou, côté backend, injecte `PlacementService`. C'est la seule couche
autorisée à décider de l'affichage.
