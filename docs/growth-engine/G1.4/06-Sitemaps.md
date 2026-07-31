# G1.4 — 06 · Sitemaps

> **Objet** : générer des sitemaps XML valides. **SHADOW** : stockés dans
> `growth_seo_sitemaps`, **JAMAIS servis** publiquement (le sitemap live `modules/sitemap`
> reste la seule source servie).

## 1. Sitemaps produits (Phase 7)

| Kind | Contenu |
|------|---------|
| `index` | référence tous les sous-sitemaps |
| `lots` | lots actifs/à venir (`/lot/<slug\|id>`, lastmod, images) |
| `sales` | ventes actives (`/vente/<id>`) |
| `categories` | pages catégorie préparées |
| `cities` | pages ville préparées |
| `sellers` | pages vendeur préparées |
| `images` | lots avec image (sitemap-image) |

## 2. Format

`SitemapEngineService` (pur) produit un XML conforme :
- `urlset` avec `xmlns` sitemaps 0.9 + `xmlns:image` pour les images ;
- `sitemapindex` pour l'index ;
- **échappement** des caractères spéciaux (`& < > "`), `loc` absolus (`SEO_SITE + path`).

## 3. Bornes

Lots/ventes/pages bornés à 5000 entrées par sitemap (au-delà, découpage à prévoir dans un
sprint futur). `url_count` est stocké par sitemap.

## 4. Shadow — ne remplace pas le live

Les sitemaps G1.4 sont des **snapshots** en base à des fins d'audit et de préparation. Le
`/api/sitemap.xml` live (`modules/sitemap`) **n'est pas modifié**. La bascule (servir les
sitemaps du moteur + robots.txt pointant dessus) relèvera d'un sprint futur, sans changer
le moteur.

## 5. Observabilité

`GET /api/admin/growth/seo/sitemaps` → dernier snapshot par kind (url_count, généré à).
