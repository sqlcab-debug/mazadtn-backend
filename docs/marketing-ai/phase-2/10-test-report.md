# 10 — Test Report (Phase 2)

## Exécuté (preuves réelles)
| Test | Commande | Résultat |
|---|---|---|
| Backend typecheck | `tsc --noEmit` | ✅ PASS (0 erreur) |
| Unit campaign-manager | `jest src/modules/campaign-manager` | ✅ **37/37 PASS** (7 suites) |
| — state machine (4) | idem | transitions valides/invalides, terminaux, aucun état publié |
| — budget guard (10) | idem | TND, 0/négatif/daily>total/devise/hard caps/durée/estimation/seuil/millimes |
| — schedule engine (3) | idem | J-7..H-0.5 futurs ; 2h→J-7/J-3/J-1 skipped ; jamais dans le passé |
| — UTM (4) | idem | déterministe, variantes distinctes, slug, destination MazadTN sûre |
| — dry-run + adapters (5) | idem | dry-run OK spend 0, invalide→FAIL, URL externe rejetée, publish()→BLOQUÉ (Meta inclus) |
| — validator (7) | idem | PASS/WARN/BLOCK (créatif/budget/date/exécution externe) |
| — performance (4) | idem | provider N/A (jamais 0), internes réels, ratio N/A si den 0 |
| Frontend node:test (campaignClient) | `node --test` | ✅ **4/4 PASS** |
| **HTTP E2E NestJS** (pipeline réel + PG WSL) | `reports/phase2-http-e2e.ts` | ✅ **PASS** (voir scénarios) |
| **Playwright chromium** (wizard) | `reports/campaign-playwright.cjs` | ✅ **PASS** (dry-run « non publié », spend 0, perf N/A, 0 appel externe) |
| **Build admin** (vite/CodeBuild) | buildspec-admin | ✅ PASS (non déployé) |

## HTTP E2E — scénarios d'acceptation
- A : create→lots→creative(APPROVED)→audience→budget 500→schedule→submit→approve→dry-run (validation OK, **wouldSpendTnd=0**) ✅
- B : créatif REJECTED → **400 bloqué** ✅
- C : budget 999999999 → **budget guard 400** ✅
- D : vente dans 2h → J-7/J-3/J-1 **skipped**, aucune planification passée ✅
- F : publish → **403 EXTERNAL_EXECUTION_DISABLED** ✅
- G : performance → provider **N/A**, internes numériques ✅
- RBAC : buyer → **403** ✅
- DB assertions : plan DRY_RUN_EXECUTED/500 TND/dry_run, exécution DRY_RUN, relation créatif, audit ≥3 ✅

## Sécurité externe
Meta/Google/TikTok/LinkedIn Ads = **0**. Advertising spend = **0 TND**. `growth.campaigns.externalExecution.enabled=false`. Aucune donnée provider requise (DRY-RUN, MockAdapters). 0 appel réseau externe (Playwright intercepté).
