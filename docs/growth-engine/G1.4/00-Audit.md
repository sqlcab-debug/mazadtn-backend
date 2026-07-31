# G1.4 — 00 · Audit

> **Objet** : relire G0.x/G1.x, cartographier les données SEO disponibles et le SEO **live
> existant** (à NE PAS modifier).

## 1. SEO live existant (préservé, non touché)

| Élément | Emplacement | Statut G1.4 |
|---------|-------------|-------------|
| Sitemap dynamique `/api/sitemap.xml` | `modules/sitemap` | **Inchangé** (seule source servie) |
| Dynamic rendering / prerender robots | `modules/prerender` | **Inchangé** |
| OG accueil + og-image.png | frontend / CloudFront | **Inchangé** |
| URLs slugs `/lot/<slug>` | live | Réutilisé en lecture |

Le SEO Engine G1.4 **prépare** des pages/méta/sitemaps en **shadow** — il **ne sert rien**
publiquement et **ne remplace pas** `/api/sitemap.xml` en G1.4.

## 2. Données SEO disponibles (sources, lecture seule)

| Donnée | Source |
|--------|--------|
| Lots (popularité, vues, enchères, récence, image, slug) | `mazadtn.lots` |
| Ventes (type, dates) | `mazadtn.sales` |
| Catégories (name_fr/ar/en) | `mazadtn.categories` |
| Villes / régions | `lots.location_governorate` (+ `common/tunisia-governorates`) |
| Vendeurs | `mazadtn.sellers` / `lots.seller_id` |
| Huissiers | `mazadtn.legal_reviews.bailiff_id` |
| Intérêt (popularité par dimension) | `growth_interest_scores` (G1.2A) |
| Conversion (performance) | `mazadtn.payments` |

## 3. Réutilisation Growth

- **Interest Graph (G1.2A)** : nombre d'utilisateurs intéressés par catégorie/ville/vendeur
  → composant « interest » du SEO Score.
- **Recommendation Core (G1.2B)** / **Activation (G1.3)** : consommables ultérieurement pour
  des pages « tendances / populaires » ; en G1.4 la popularité vient du catalogue + intérêt.
- **Governance/audit (G0.3)**, **Feature flags (G0.2)** : réutilisés.

## 4. Limites de données (documentées)

- **Pas de colonne `brand`/`model`** sur les lots → pages « marque » = **futur**
  (enrichissement catalogue).
- **Pas de colonne `slug`** sur catégories → slug dérivé du `name_fr` (déterministe).

## 5. Décisions d'architecture

1. **Nouveau module** `growth-seo`, 100 % additif, gaté `growth.seoEngine.enabled` (OFF).
2. **8 tables** (`growth_seo_*` : pages, keywords, scores, history, sitemaps, redirects,
   audit, + weights configurables).
3. **Moteurs purs** (scorer, meta, jsonld, sitemap, quality) → testables, déterministes.
4. **NE PUBLIE RIEN** : statut `ready` + drapeau `published=false`. La publication
   progressive future n'exigera **pas** de changement d'architecture.
5. **Ne touche pas** au sitemap live ni au prerender.

**Conclusion** : implémentation réalisable **sans régression** et **sans modification** du
SEO live. Feu vert.
