# G2.3 — 08 · Tests (Phase 9)

**Exécution** : `--runInBand` (les workers Jest OOM en parallèle sur les suites Growth ; ce
n'est pas une régression mais une limite mémoire du process). `NODE_OPTIONS=--max-old-space-size=3072`.

---

## 1. Suites G2.3 (18 tests)

| Suite | Tests | Couvre |
|-------|-------|--------|
| `growth-readiness/canary-policy.spec.ts` | 6 | Mapping trafic→politique (0/1/5/10/100/custom), INTERNAL_ONLY vs OFF, publicExposed, référentiel `list()` |
| `growth-readiness/readiness.spec.ts` | 6 | Verdict GO / GO_WITH_RESERVES / NO_GO, WARNING non bloquant, checklist, ne lève jamais |
| `growth-readiness/pipeline-validation.spec.ts` | 2 | 8 étapes ordonnées + latence ; étape en erreur → `ok:false`, `allOk:false`, jamais d'exception |
| `growth-readiness/rollback-drill.spec.ts` | 4 | Seed absent, 2 cycles + reset draft (finally), bornage [1,5], rollback < 30 s |

## 2. Whitelist (dans `growth-experiments/engine/feature-decision.spec.ts`)

Ajout de 2 tests + mise à jour du mock (`isInternalTester`) :
- **testeur interne + rollout 0 %** → `reason=internal_tester`, `enabled=true`, `variant=treatment`.
- **non-testeur + rollout 0 %** → `reason=out_of_traffic`, `enabled=false` (reste invisible).

Les 7 tests FeatureDecision préexistants restent verts (mock `isInternalTester → false` par défaut).

## 3. Non-régression Growth (batch, in-band)

| Module | Tests |
|--------|-------|
| growth-experiments | 31 |
| growth-placements | 17 |
| growth-recommendations | 35 |
| **growth-readiness** | **18** |
| growth-foundations | 6 |
| growth-engine | 10 |
| growth-alerts | 23 |
| growth-interests | 24 |
| growth-seo | 33 |
| growth-recommendations-activation | 18 |
| **Total** | **215 ✅** |

> La tentative de lancer *tout* `growth-` dans un seul process Jest OOM (heap) — c'est une limite
> mémoire du process, **pas** un échec de test ; le batch par module confirme 215/215 verts.

## 4. Typecheck & frontend

- **Backend** : `tsc --noEmit -p tsconfig.build.json` → **0 erreur**.
- **Admin front** : `eslint` sur les fichiers G2.3 → **0 erreur** dans `GrowthReadinessPanel.jsx`
  (les 3 erreurs d'imports inutilisés d'`AdminContentPanel` + le warning `compact` d'`AdminSidebar`
  sont **préexistants**, hors périmètre). `vite build` → **2661 modules, build OK**.
