# 08 — Test Report (Phase 1)

## Exécuté (preuves réelles)
| Test | Commande | Résultat |
|---|---|---|
| Backend typecheck | `npx tsc -p tsconfig.build.json --noEmit` | ✅ PASS (0 erreur) |
| Unit ai-provider + marketing-content | `jest src/modules/ai-provider src/modules/marketing-content` | ✅ **25/25 PASS** (4 suites) |
| — Readiness déterministe (7) | idem | ✅ complet/sans photo/desc courte/prix absent/engagement N/A/titre manquant |
| — Sanitizer PII (5) | idem | ✅ email/tel/ip/iban/url/html masqués, allowlist, prompt-injection=donnée |
| — Mock provider (7) | idem | ✅ structuré, **anti-hallucination** (JCB TLT35 2004 → n'invente pas 2006/5t/garantie), missingInfo, arabe UTF-8, canaux, vidéo, tokens |
| — Content policy (6) | idem | ✅ email/URL/claim/prix/vide → INVALID |
| Frontend node:test assistantClient | `node --test .../assistantClient.test.mjs` | ✅ **5/5 PASS** |
| **HTTP E2E NestJS** (pipeline réel + MockAI + PG WSL) | `reports/phase1-http-e2e.ts` | ✅ **PASS** : analyze OK, content 2×2=4 drafts, approve (published=false), reject, readiness, video AR UTF-8, generations persistées, **RBAC buyer→403**, DTO variants>3→400 |
| **Playwright chromium** (flux assistant) | `reports/assistant-playwright.cjs` | ✅ **PASS** : générer→4 drafts→facebook→approuver→« non publié », **0 appel externe**, 0 erreur JS |
| **Build frontend admin** (vite/CodeBuild) | buildspec-admin | ✅ PASS (non déployé) |

## Scénarios d'acceptation
- A (lot pro complet : analyse + content FB/LinkedIn FR + approve) : ✅ (HTTP E2E)
- B (lot incomplet → missingInformation, readiness plus bas, pas d'invention) : ✅ (unit mock + readiness)
- C (prompt injection dans description) : ✅ traité comme donnée (unit sanitizer)
- D (arabe) : ✅ UTF-8 valide (unit + HTTP video AR)
- E (provider indisponible → FAILED, pas de régression) : ✅ (service try/catch → status FAILED)
- F (IA désactivée → endpoint refuse proprement) : ✅ (gating `assertEnabled` → 403)

## Sécurité externe
MockAIProvider uniquement. OpenAI/Anthropic/Google AI calls = 0. Meta/Google Ads/TikTok/LinkedIn = 0. Spend = 0 TND. `growth.ai.externalCalls.enabled=false`.

## Compléments Checkpoint A (exécutions réelles supplémentaires)
| Test | Commande | Résultat |
|---|---|---|
| Service gating + fail-safe (3) | `jest .../marketing-content.service.spec.ts` | ✅ IA désactivée→Forbidden (0 appel provider) ; panne provider→status FAILED (pas de throw métier) ; nominal→OK |
| **DB assertions §34** | `reports/phase1-db-assertions.ts` (service réel + PG WSL) | ✅ provider=mock, prompt_version persistée, prompt_name analyse, **actor d'approbation persisté**, **regenerate crée un nouvel enregistrement** (3 générations), **0 PII** dans structured_output/content, approve=non publié |
| Bug corrigé (content-policy) | année du titre (« 2004 ») prise pour un prix → faux positif INVALID | ✅ corrigé : contrôle prix seulement si mention devise + exclusion années 1900-2100 ; 28/28 unit tests OK, HTTP E2E OK |

Total backend unit Phase 1 : **28 PASS** (readiness 7, sanitizer 5, mock 7, policy 6, service 3). Provider selection : mock par défaut (factory), aucun basculement silencieux vers un provider réel (fail-safe repli mock). External AI/ads calls = 0 ; spend = 0 TND.
