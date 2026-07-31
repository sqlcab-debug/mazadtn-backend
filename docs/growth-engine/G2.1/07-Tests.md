# G2.1 — 07 · Tests

## 1. Backend — tests unitaires

| Fichier | Cible | Cas |
|---------|-------|-----|
| `engine/placement.spec.ts` | PlacementService (gate/FeatureDecision/reco/fallback) | 7 |
| `engine/placement-fallback.spec.ts` | fallback (stratégies) | 5 |

**Placement** — plateforme OFF → disabled (court-circuit avant FeatureDecision) ; feature
control → disabled (aucun changement visuel) ; feature ON + reco → **shown** ; reco vide →
**fallback** ; placement inconnu → disabled ; `resolveHomepage` → tous les placements ; ne
lève jamais.

**Fallback** — reco_anonymous / popular_sales / catalog / stratégie inconnue → none ; ne
lève jamais.

```
Test Suites: 2 passed, 2 total
Tests:       12 passed, 12 total
```
Non-régression Growth backend : **170 tests** (34 suites) verts en `--runInBand`.
```bash
NODE_OPTIONS=--max-old-space-size=3072 npx jest src/modules/growth-placements --runInBand
```
> Note : lancer les suites Growth ensemble en mode parallèle fait crasher des workers jest
> (OOM local) ; `--runInBand` donne le résultat fiable (34/34 suites, 170/170 tests).

## 2. Backend — typecheck

`tsc --noEmit -p tsconfig.build.json` → **0 erreur**.

## 3. Frontend — portes qualité

- Lint fichiers G2.1 (`src/components/growth`, `GrowthPlacementsPanel`) → **0 erreur**
  (3 warnings pré-existants hors périmètre).
- `vite build` → **✅ 2655 modules**.
- Admin déployé ; bundle live contient « Placement Engine » / « growth-placements ».

## 4. Vérification live (smoke)

| Test | Résultat |
|------|----------|
| `/growth/placements/homepage` (public) | **200** `{ disabled:true, items:[] }` (flags OFF) |
| `/growth/placements/search` | **200** |
| `/admin/growth/placements` | **401** (protégé) |
| `/growth/feature/homepage_reco` | **200** (FeatureDecision) |
| `/lots/active` (métier) | **200** |
| Admin bundle | contient « Placement Engine » |
| www public | titre inchangé (intact) |

## 5. Correspondance Phase 9

| Demandé | Couvert |
|---------|---------|
| Tests API | smoke live (public + admin) |
| Tests placement | placement.spec |
| Tests fallback | placement-fallback.spec |
| Tests FeatureDecision | placement.spec (feature control → disabled) |
| Tests Dashboard | agrégats + smoke admin |
| Tests Frontend | lint + build + bundle live |
| Tests Performance | résolution parallèle (resolveScope) ; compute_ms tracé |

## 6. Réserve

Pas de test-runner frontend dans le repo (cf. G2.0). Vérification front = lint + build +
bundle live. Suite vitest recommandée en incrément dédié.
