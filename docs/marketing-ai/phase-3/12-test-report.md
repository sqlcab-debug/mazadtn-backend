# 12 — Test Report (Phase 3)

## Exécuté (preuves réelles)
| Test | Commande | Résultat |
|---|---|---|
| Backend typecheck | tsc --noEmit | PASS (0 erreur) |
| Unit decision-engine | jest src/modules/decision-engine | **38/38 PASS** (6 suites) |
| — auction phase (7) | idem | ended/unknown/final/urgency/acceleration/discovery/started |
| — funnel diagnosis (5) | idem | insufficient/traffic/registration/bidder/healthy |
| — confidence (4) | idem | all-fresh HIGH, no-data UNKNOWN, small-sample dégrade, stale pénalise |
| — priority score (3) | idem | déterministe/borné, ended→0, low-traffic > healthy |
| — rule engine (11) | idem | healthy→NO_ACTION, low-readiness, traffic-gap CREATE/INCREASE, reg-gap, bidder-gap, ended-only, low-sample-only, max 3, impact UNKNOWN, versioning |
| — channel/budget/alert (8) | idem | pro→linkedin, budget N/A si UNKNOWN + borné, alert répétition/hystérésis/dedup |
| Frontend node:test (decisionClient) | node --test | **4/4 PASS** |
| **HTTP E2E NestJS** (pipeline réel + PG WSL) | reports/phase3-http-e2e.ts | **PASS** (A-H + RBAC + DB) |
| **Playwright chromium** (Decision Center) | reports/decision-playwright.cjs | **PASS** (priorité, WHY/impact UNKNOWN, draft non publié, 0 externe) |
| Build admin (vite/CodeBuild) | buildspec-admin | PASS (non déployé) |

## HTTP E2E — scénarios d'acceptation
- A healthy → NO_ACTION (shadow=true) ; B high priority → CREATE_CAMPAIGN + canaux (pro→linkedin) ; C readiness faible → IMPROVE_LOT_CONTENT (pas CREATE_CAMPAIGN) ; D 1000 vues / 5 inscr → REGISTRATION_GAP ; E faible échantillon → WAIT_FOR_MORE_DATA (confiance non HIGH) ; F proposition → campagne DRAFT (non approuvée/planifiée/publiée) ; G dismiss ; H snapshot shadow + engine_version + fingerprint. RBAC buyer→403. list>=5.

## Sécurité externe
Aucun appel Meta/Google/TikTok/LinkedIn/AI provider. Aucune publication. Advertising spend = 0 TND. autoExecution=false. proposals→DRAFT only.

## Compléments Checkpoint A (preuves explicites supplémentaires)
| Preuve | Méthode | Résultat |
|---|---|---|
| Frontière anti-mutation (§2/§16) | grep decision-engine → appels campaign-manager | ✅ UNIQUEMENT `createPlan` + `addLots` (DRAFT) ; AUCUN approve/schedule/dryRun/publish/setBudget/spend |
| Absence de PII (§27) | grep code + DDL decision-engine | ✅ AUCUN champ email/phone/ip/rib/token/visitorId/sessionId/mfa/password/iban |
| Fingerprint déterministe (§28) | `decision-fingerprint.spec.ts` (3 tests) | ✅ même contenu→même empreinte, ignore le delta temps volatil, signal modifié→empreinte ≠. **Correctif** : fingerprint stable extrait (excl. timeToAuctionMs). |
| Idempotence DDL (§25) | DDL rejouée 2× via psql (WSL, ON_ERROR_STOP=1) | ✅ 9 « already exists, skipping », 0 ERROR, exit 0 |
| Backend unit total | jest src/modules/decision-engine | ✅ **41/41** (38 + 3 fingerprint) |

autoExecution = OFF absolu (fail-closed). proposals → DRAFT only. 0 appel externe, 0 TND, rien déployé.
