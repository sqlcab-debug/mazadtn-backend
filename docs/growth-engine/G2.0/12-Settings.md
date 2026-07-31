# G2.0 — 12 · Settings

`GrowthSettingsPanel` — onglet `growth-settings`. LECTURE SEULE.

## APIs
- `/admin/growth/interests/weights`, `/admin/growth/recommendations/weights`, `/admin/growth/seo/weights`

## Contenu
Onglets **Interest Graph / Recommendations / SEO** → table des **poids & paramètres
configurables** (clé, valeur, catégorie, description). Couvre poids de scoring, TTL de cache,
demi-vie de décroissance, seuils de guard rails.

**Lecture seule** : les modifications passent par la base (app_settings / tables de poids)
sous RBAC + MFA. Recherche/tri/pagination/export/états.
