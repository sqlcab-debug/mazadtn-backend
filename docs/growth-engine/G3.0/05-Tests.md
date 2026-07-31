# G3.0 — 05 · Tests (Phase 8)

**Exécution** : `--runInBand`, `NODE_OPTIONS=--max-old-space-size=3072` (workers Jest OOM en
parallèle sur les suites Growth — limite mémoire du process, pas une régression).

---

## 1. Nouvelles suites / tests G3.0

| Suite | Tests | Couvre |
|-------|-------|--------|
| `growth-foundations/config/internal-tester.spec.ts` | 8 | `isInternalTester` : admin / super_admin / internal_tester → true ; buyer / seller / anonyme → false ; whitelist email + userId (insensible casse) ; email absent → false |
| `growth-readiness/operations.spec.ts` | 5 | KPI (CTR/conversion/couverture), aucune division par zéro, overview mode INTERNAL_ONLY, canary readiness 7 axes + verdict, Performance WARNING si latence > 1500 ms |
| `growth-experiments/…/feature-decision.spec.ts` | (rappel G2.3) | whitelist : interne + 0 % → treatment ; non-interne + 0 % → out_of_traffic |

## 2. Non-régression Growth (batch, in-band)

| Module | Tests |
|--------|-------|
| growth-foundations | **14** (+8 internal-tester) |
| growth-readiness | **23** (+5 operations) |
| growth-experiments | 31 |
| growth-placements | 17 |
| growth-recommendations | 35 |

Modules inchangés (G2.3) restant verts : growth-engine 10, growth-alerts 23, growth-interests 24,
growth-seo 33, growth-recommendations-activation 18. **Total Growth : 228 tests verts.**

## 3. Couverture par thème (exigence Phase 8)

| Thème demandé | Couvert par |
|---------------|-------------|
| tests internal users | `internal-tester.spec` (rôles) |
| tests whitelist | `internal-tester.spec` (email/userId) + `feature-decision.spec` |
| tests telemetry | `operations.spec` (KPI impressions/clics/CTR) |
| tests dashboard | `operations.spec` (overview/kpis) |
| tests fallback | `operations.spec` (couverture shown/fallback) + `placement` (G2.1) |
| tests feature decision | `feature-decision.spec` (whitelist + trafic) |
| tests performance | `operations.spec` (canary Performance seuil 1500 ms) |

## 4. Qualité

- **Backend typecheck** : `tsc --noEmit` → **0 erreur**.
- **Front lint** : `GrowthOperationsPanel.jsx` + `GrowthCanaryReadinessPanel.jsx` → **0 erreur**.
- **Front build** : `vite build` → **2663 modules, OK**.
