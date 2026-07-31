# G1.4 — 08 · API

> **Admin uniquement** (ADMIN/SUPER_ADMIN). Lecture pour le dashboard ; mutations MFA +
> audit. **Aucune** route publique — le moteur ne publie rien.

## 1. Endpoints (`/api/admin/growth/seo`)

| Méthode | Route | Contenu |
|---------|-------|---------|
| GET | `/api/admin/growth/seo` | overview + pages par type + couverture canonical + stats moteur |
| GET | `/api/admin/growth/seo/pages` | liste des pages préparées |
| GET | `/api/admin/growth/seo/top` | top pages par SEO Score |
| GET | `/api/admin/growth/seo/sitemaps` | dernier snapshot par kind |
| GET | `/api/admin/growth/seo/jsonld` | échantillon de JSON-LD généré |
| GET | `/api/admin/growth/seo/weights` | poids configurables |
| GET | `/api/admin/growth/seo/health` | SEO Health (qualité) |
| POST | `/api/admin/growth/seo/recalculate` | **MFA** — prépare toutes les pages + sitemaps (shadow) + audit |
| POST | `/api/admin/growth/seo/replay` | **MFA** — replay reproductible + audit |

## 2. Réponses (extraits)

`recalculate` → `{ disabled:false, pages, ready, avgScore, sitemaps:{lots,sales,…}, computeMs }`.
`replay` → `{ reproducible:true, pages }`. Si le moteur est OFF → `{ disabled:true }`.

## 3. Sécurité

- `JwtAuthGuard + RolesGuard` (ADMIN/SUPER_ADMIN) sur toutes les routes.
- `recalculate` / `replay` : `+ MfaEnforcementGuard`.
- Mutations → `growth_governance_audit` + `growth_seo_audit`.

## 4. Cohabitation

Le SEO Engine expose **uniquement** `/api/admin/growth/seo/*` — aucune collision avec le
sitemap live (`/api/sitemap.xml`) ni les autres modules Growth admin.

## 5. Consommation future

Les futurs consommateurs (frontend, robots.txt, réseaux sociaux) liront ces données **après**
la bascule de publication — via un contrôleur public dédié (sprint futur), sans changer cette
API admin.
