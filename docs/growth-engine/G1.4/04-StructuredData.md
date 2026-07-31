# G1.4 — 04 · Structured Data (JSON-LD)

> **Objet** : préparer des **données structurées Schema.org** valides. **Validation
> intégrée**. SHADOW : jamais injecté dans le HTML public.

## 1. Types produits (Phase 5)

| Type Schema.org | Constructeur | Usage |
|-----------------|--------------|-------|
| `Organization` | `organization()` | Identité MazadTN (toutes pages) |
| `BreadcrumbList` | `breadcrumb(items)` | Fil d'Ariane |
| `ItemList` | `itemList(name, lots)` | Liste de lots d'une page |
| `Product` + `Offer` | `product(lot)` | Fiche lot (prix TND, disponibilité) |
| `Event` (enchère) | `auction(sale)` | Vente aux enchères (dates, en ligne) |
| `FAQPage` | `faq(qa)` | Questions/réponses |

> Schema.org n'a pas de type « Auction » → l'enchère est modélisée par un `Event` daté
> (`additionalType: SaleEvent`, `OnlineEventAttendanceMode`).

## 2. Validation intégrée

`validate(node)` vérifie : `@context = https://schema.org`, présence de `@type`,
sérialisabilité, non-vide, + contraintes par type (`ItemList`/`BreadcrumbList` →
`itemListElement` tableau ; `FAQPage` → `mainEntity` tableau). `validateAll(nodes)` agrège
les erreurs.

Une page dont un nœud JSON-LD est invalide est marquée `INVALID_JSON` par le Quality Engine
et n'atteint pas le statut `ready`.

## 3. Persistance

Les nœuds JSON-LD d'une page sont stockés dans `growth_seo_pages.jsonld_json` (JSONB).
Aperçu admin : `GET /api/admin/growth/seo/jsonld`.

## 4. Déterminisme & pureté

`JsonLdService` est **pur** (aucune I/O) → testable et reproductible. Les URLs sont dérivées
de `SEO_SITE` + identifiants/slug.

## 5. Extensibilité

Ajouter un type (ex. `AggregateRating`, `PriceSpecification` détaillée) = une nouvelle méthode
+ une règle de validation, sans impacter les pages existantes.
