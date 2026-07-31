# G1.4 — 05 · Meta Engine

> **Objet** : générer les balises méta. **Shadow** : préparées, jamais injectées dans le
> HTML public en G1.4.

## 1. Sorties (Phase 6)

| Balise | Règle |
|--------|-------|
| `title` | `<Nom> — enchères judiciaires \| MazadTN`, **borné à 60** caractères |
| `description` | « N lots en enchère pour <Nom>… », **70–160** caractères |
| `canonical` | `SEO_SITE + path` |
| `robots` | `index,follow` (**préparé**, non appliqué en shadow) |
| OpenGraph | `og:title/description/type/url/site_name/image/locale` |
| Twitter | `twitter:card=summary_large_image` + title/description/image |
| hreflang | **FR** (racine), **AR** (`/ar…`), **EN** (`/en…`) + `x-default` |

## 2. Locales (FR/AR/EN)

Les alternates hreflang sont construits pour les 3 locales. `og:locale` est adapté
(`fr_FR`/`ar_TN`/`en_US`). Les catégories disposent de `name_fr/ar/en` en base pour un
enrichissement multilingue ultérieur.

## 3. Bonnes pratiques appliquées

- Longueurs contrôlées (title ≤ 60, description 70–160) → moins de troncature SERP.
- Canonical systématique → évite le contenu dupliqué.
- OG/Twitter complets → meilleur rendu social.
- Image OG par défaut (`/og-image.png`) réutilisée du SEO live.

## 4. Pureté & déterminisme

`MetaEngineService` est **pur** → testable. Mêmes entrées → mêmes balises. Stockées dans
`growth_seo_pages.meta_json`.

## 5. Shadow

`robots` et les balises sont **calculés** mais **non injectés** : le frontend public n'est
pas modifié. La bascule vers l'injection réelle relèvera d'un sprint futur (publication).
