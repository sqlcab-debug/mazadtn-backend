# G1.4 — 03 · Landing Pages

> **Objet** : préparer automatiquement des modèles de landing pages. Le moteur **ne publie
> rien** — il prépare (statut `draft`/`ready`, `published=false`).

## 1. Types générés (Phase 4)

| Type | Source | Chemin |
|------|--------|--------|
| `category` | catégories actives | `/categorie/<slug>` |
| `city` | gouvernorats des lots | `/ville/<slug>` |
| `seller` | vendeurs (top 50 par activité) | `/vendeur/<id>` |
| `bailiff` | `legal_reviews.bailiff_id` | `/huissier/<id>` |
| `sale_type` | types de vente | `/type-vente/<slug>` |
| `category_city` | combinaisons (top 60) | `/categorie/<slug>/ville/<slug>` |
| `category_budget` | catégorie × bande de budget | `/categorie/<slug>/budget/<band>` |
| `brand` | — | **futur** (pas de donnée `brand`) |

Bornes anti-explosion : sellers ≤ 50, category_city ≤ 60, budgets ≤ 5/catégorie, total ≤ 1000.

## 2. Contenu d'une page préparée

- **path** + **canonical** (`SEO_SITE + path`),
- **title / description** (Meta Engine, cf. `05`),
- **meta_json** (OG/Twitter/robots/hreflang),
- **jsonld_json** (Organization + Breadcrumb + ItemList, cf. `04`),
- **seo_score** + explication (cf. `02`),
- **keywords** (générés depuis le nom/entité),
- **item_count** (nombre de lots),
- **status** : `ready` si aucun problème qualité, sinon `incomplete`.

## 3. Persistance & idempotence

`growth_seo_pages` avec index unique `(page_type, entity_key, locale)` → un `recalculate`
**met à jour** les pages existantes (pas de doublon). Scores historisés dans
`growth_seo_scores` ; mots-clés dans `growth_seo_keywords`.

## 4. Publication (future, sans changement d'architecture)

Une page `ready` a `published=false` en G1.4. Un sprint futur pourra :
1. basculer `published=true` sur les pages validées,
2. servir ces pages (nouveau contrôleur public) + les intégrer au sitemap **réel**,
sans modifier le moteur ni les tables. Le champ `published` est déjà prévu.

## 5. Déterminisme

Slugs et contenu dérivés de façon déterministe (nom → slug, agrégats → score) → un même état
catalogue produit les mêmes pages (reproductible).
