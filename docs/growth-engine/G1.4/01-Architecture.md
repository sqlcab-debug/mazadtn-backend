# G1.4 — 01 · Architecture (SEO Intelligence Engine)

> **Objet** : devenir la **source officielle** (future) de toutes les données SEO —
> landing pages, méta, données structurées, sitemaps. 100 % **SHADOW**, **NE PUBLIE RIEN**,
> gaté OFF. Aucun appel externe, aucune IA, aucune modif métier.

## 1. Vue d'ensemble

```
Catalogue (lots/sales/categories/sellers/legal_reviews)  +  Interest Graph (G1.2A)
                                    │
                              SeoService (orchestrateur, SHADOW)
        ┌──────────┬───────────┬───────────┬───────────┬───────────┐
   SeoScorer   MetaEngine   JsonLdService  Sitemap    SeoQuality  Weights (config)
   (0→100)     (meta+og+    (Schema.org    Engine     (checks)
   explicable  hreflang)    +validation)   (XML)
        └────────────────── growth_seo_* (SHADOW) ──────────────────┘
         pages · keywords · scores · history · sitemaps · redirects · audit · weights
```

- **Query-driven** : calcul à la demande (admin) — hors chemin métier, aucun ralentissement.
- **NE PUBLIE RIEN** : pages en statut `ready`/`draft`, `published=false`. Le sitemap live
  (`modules/sitemap`) reste la seule source servie.
- Le métier n'importe **rien** du module.

## 2. Objectif stratégique

Seule source SEO : aucun autre module ne devra générer de balises SEO ni de sitemaps.
Conçu pour **publier progressivement** les pages validées dans un sprint futur **sans changer
l'architecture** (basculer `published=true` + servir les pages `ready`).

## 3. Ce qui est préparé (Phases 3–7)

- **SEO Score** 0→100 (popularité, intérêt, volume, visites, enchères, fraîcheur,
  performance, complétude), **explicable**, poids **configurables**.
- **Landing pages** : catégorie, ville, vendeur, huissier, type de vente + combinaisons
  (catégorie+ville, catégorie+budget). Marque = futur (pas de donnée).
- **Données structurées** : Organization, BreadcrumbList, ItemList, Product, Offer, Event
  (enchère), FAQ — **validées**.
- **Méta** : title, description, canonical, OpenGraph, Twitter, robots, hreflang FR/AR/EN.
- **Sitemaps** : index + lots/ventes/catégories/villes/vendeurs/images — **shadow**.

## 4. Feature flags

`growth.enabled` + `growth.seoEngine.enabled` (OFF par défaut). OFF → `recalculate`/`replay`
renvoient `{ disabled:true }`, aucune préparation.

## 5. Composants

| Composant | Rôle |
|-----------|------|
| `SeoService` | Orchestrateur : génère/persiste pages + sitemaps ; recalculate/replay/health |
| `SeoScorerService` | SEO Score pur, explicable |
| `MetaEngineService` | Méta (title/desc/canonical/OG/Twitter/robots/hreflang) |
| `JsonLdService` | JSON-LD Schema.org + validation |
| `SitemapEngineService` | Sitemaps XML (urlset + index) |
| `SeoQualityService` | Détection de problèmes SEO |
| `SeoWeightsService` | Poids configurables |
| `SeoDashboardService` | Observabilité admin |

## 6. Persistance (8 tables `growth_seo_*`)

`pages, keywords, scores, history, sitemaps, redirects, audit, weights`. DDL idempotent au
boot, vides tant que OFF, aucune FK dure.

## 7. Contraintes respectées

Aucune modif métier · aucune régression · aucun ralentissement · aucun appel IA externe ·
aucune génération de contenu public tant que OFF · ne touche pas au SEO live.
