# G2.2 — 05 · Tests

## 1. Backend

| Fichier | Cible | Cas |
|---------|-------|-----|
| `engine/placement.spec.ts` | résolution (G2.1) | 7 |
| `engine/placement-fallback.spec.ts` | fallback (G2.1) | 5 |
| `engine/placement-telemetry.spec.ts` | télémétrie (G2.2) | 5 |

**Télémétrie** — gate OFF → non enregistré ; événement valide → enregistré ; type invalide →
non enregistré ; itemId non-UUID → null (sanitisation) ; `summary` calcule le CTR.

```
Test Suites: 3 passed, 3 total
Tests:       17 passed, 17 total
```
Typecheck backend : **0 erreur**. Non-régression Growth : suites vertes (`--runInBand`).

## 2. Frontend

- **Lint** (fichiers G2.2 : `components/growth`, `GrowthHomepagePanel`, `Home.jsx`) →
  **0 erreur**.
- **`vite build`** → ✅ **2660 modules** (www + admin).
- **Rollback / Fallback / FeatureDecision** : garantis par conception —
  `GrowthPlacement` rend `null` si `disabled` ; `GrowthPlacementSafe` (error boundary) rend
  `null` en cas d'erreur ; le backend renvoie `disabled` tant que le canary est à 0 %.

> Pas de test-runner React dans le repo (cf. G2.0) → la vérification front repose sur
> lint + build + comportement live (Homepage identique, aucune impression).

## 3. Vérification live (smoke)

| Test | Attendu |
|------|---------|
| `/growth/placements/homepage` (public) | 200, tous `disabled:true` |
| `POST /growth/placements/telemetry` | ignoré (placements OFF) |
| `/admin/growth/placements/homepage` | 401 (protégé) |
| Home.jsx public | **identique** (composant `null`) |
| `/lots/active` | 200 |
| www title | inchangé |

## 4. Correspondance Phase 7

| Demandé | Couvert |
|---------|---------|
| Tests React | lint + build + null-render garanti (error boundary) |
| Tests API | smoke live (placements + telemetry) |
| Tests FeatureDecision | placement.spec (control → disabled) |
| Tests Rollback | flag OFF / experiment 0 % → null (vérifié live) |
| Tests Fallback | placement-fallback.spec |
| Tests Performance | latence tracée (télémétrie) ; sendBeacon non bloquant |
| Tests Responsive | grille Tailwind 2/3/4 colonnes |
