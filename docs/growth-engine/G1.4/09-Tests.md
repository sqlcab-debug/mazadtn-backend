# G1.4 — 09 · Tests

> Tests unitaires déterministes (mocks), sans base ni Redis.

## 1. Fichiers

| Fichier | Cible | Cas |
|---------|-------|-----|
| `scoring/seo-scorer.spec.ts` | SEO Score (pur) | 5 |
| `meta/meta-engine.spec.ts` | méta / hreflang / OG | 6 |
| `structured-data/jsonld.spec.ts` | JSON-LD + validation | 6 |
| `sitemap/sitemap-engine.spec.ts` | sitemaps XML | 5 |
| `quality/seo-quality.spec.ts` | détection de problèmes | 7 |
| `engine/seo.service.spec.ts` | orchestration (gate/génération/recalcul/replay) | 4 |

## 2. Couverture des invariants

**Scoring** — borné 0→100 ; somme des points = score ; **reproductible** ; entité froide <
chaude ; la complétude contribue.

**Meta** — title ≤ 60 ; description 70–160 ; canonical = SITE+path ; **hreflang FR/AR/EN +
x-default** ; OG/Twitter cohérents ; robots `index,follow`.

**JSON-LD** — Organization/Breadcrumb/ItemList/Product/Event/FAQ **valides** ; validation
rejette `@context`/`@type` manquants et ItemList vide ; `validateAll` agrège.

**Sitemap** — XML bien formé, `loc` absolus, count correct, **échappement** `&<>"`, support
**images**, index, loc http conservé.

**Quality** — page complète → 0 problème ; empty/canonical/meta manquants ; description
courte/longue ; JSON-LD invalide ; **doublons** ; **boucles de redirection** (vs linéaire).

**Service** — gate OFF → `disabled` (aucune requête) ; `computeAll` génère plusieurs types de
pages (meta+jsonld+score) ; `recalculate` persiste + génère les sitemaps ; **replay
reproductible**.

## 3. Résultat

```
Test Suites: 6 passed, 6 total
Tests:       33 passed, 33 total
```
Non-régression Growth (G1.0→G1.3) : **96 tests** verts.
Commande :
```bash
NODE_OPTIONS=--max-old-space-size=2560 npx jest src/modules/growth-seo
```

## 4. Typecheck

```bash
NODE_OPTIONS=--max-old-space-size=2560 node node_modules/typescript/bin/tsc --noEmit -p tsconfig.build.json
# → 0 erreur
```

## 5. Correspondance Phase 11

| Demandé | Couvert |
|---------|---------|
| Tests unitaires | scorer, meta, quality |
| Tests sitemap | sitemap-engine |
| Tests JSON-LD | jsonld |
| Tests canonical | meta (canonical) + quality (missing_canonical) |
| Tests scoring | seo-scorer |
| Tests dashboard | agrégats (via service) + smoke |
| Tests API | routes montées + protégées (smoke) |
| Tests performance | `computeMs` mesuré ; requêtes GROUP BY bornées |
| Tests replay | service (`replay` reproductible) |

## 6. Limites

Mocks `DataSource` : valident le **contrat** (génération, scoring, XML, validation, gating,
reproductibilité), pas la persistance réelle — couverte par la vérif d'observabilité en pré-prod.
