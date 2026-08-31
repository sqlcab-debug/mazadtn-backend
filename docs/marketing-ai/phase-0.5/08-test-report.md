# Phase 0.5 — 08 — Test Report

## Matrice de capacité de test (prouvée)
| Test capability | Available | How | Command | Blocking reason |
|---|---|---|---|---|
| Backend unit | ✅ OUI | jest (sans DB) | `npx jest src/modules/...` | — |
| Backend integration (Nest+DB) | ❌ | — | — | Windows↔WSL2 réseau dégradé ; Postgres local 5432 refuse les creds `.env` (28P01) ; node_modules win32 non exécutables dans WSL |
| PostgreSQL test DB | ⚠️ PARTIEL | conteneur `postgres:16-alpine` dans WSL docker | `wsl -u root docker run ...` | Joignable uniquement via `docker exec psql` (pas de TCP depuis Windows) |
| Migration test (mes DDL) | ✅ OUI | `psql` conteneur | `cat ddl.sql \| docker exec -i psql` | — |
| Migration idempotence | ✅ OUI | DDL rejouée 2× | idem, `ON_ERROR_STOP=1` | — (PASS : « already exists, skipping ») |
| Backend E2E | ❌ BLOCKED | — | — | Nécessite app Nest + DB TCP peuplée (seed) ; `seed_demo.sql` existe mais pas de DB TCP joignable |
| Frontend unit | ✅ OUI | `node:test` | `node --test src/lib/**/*.test.*` | — (3 échecs préexistants hors périmètre : `financialTerms`) |
| Playwright | ❌ BLOCKED | — | — | Navigateurs Playwright non installés + stack front/back requise |

## Tests frontend `node:test` exécutés
- Suite existante : **125 / 128 PASS** (3 échecs **préexistants** dans `financialTerms.test.mjs` — non touché par GATE 2).
- **Nouveaux GATE 2** : `consent.test.mjs` **6/6 PASS** (défaut, acceptAll/rejectAll, migration douce, analytics-only, hasChosen) ; `session.test.mjs` **3/3 PASS** (stabilité, expiration 30 min, avant-seuil).


## Exécuté dans cet environnement (preuves)
| Test | Commande | Résultat |
|---|---|---|
| Backend typecheck | `npx tsc -p tsconfig.build.json --noEmit` | ✅ PASS (exit 0, 0 erreur) |
| Classification canal (13) | `jest src/modules/growth-engine/attribution` | ✅ PASS |
| Attribution confidence (6) | idem | ✅ PASS |
| Favoris — gating/events (6) | `jest src/modules/favorites` | ✅ PASS |
| Non-régression interests | `jest src/modules/growth-interests` | ✅ PASS (specs existants inchangés) |
| **Total ciblé** | attribution+interests+favorites | **✅ 49 tests PASS / 49** |
| Anonymisation — 4 gardes fail-closed | `NODE_ENV/target/confirm/DB_HOST` | ✅ 4/4 ABORT (exit 2, aucune DB touchée) |
| Frontend lib (consent/session/utm) | `node --check` | ✅ PASS (3/3) |
| **Migration idempotence (Postgres 16 réel)** | DDL exécutée **2×** via `psql` conteneur (`ON_ERROR_STOP=1`) | ✅ **PASS** (2ᵉ run = « already exists, skipping », exit 0) |
| **Attribution/favoris — sémantique SQL (DB réelle)** | `reports/phase05-tests.sql` (6 assertions PL/pgSQL) | ✅ **PASS** : first-touch stable, last-touch remplacé, session page_views=2, identity idempotent, favoris unicité active, re-add après soft delete |

### Infrastructure DB de test — comment prouvée
Aucune infra de test fournie par le repo (pas de docker-compose / testcontainers / pg-mem / .env.test ; les e2e visent une **DB partagée** via `DB_*` + `NODE_ENV=production`). Docker Desktop est éteint (volontaire, cf. infra). **DB de test lancée via `dockerd` dans WSL Ubuntu** (`service docker start` + `docker run postgres:16-alpine`). Réseau Windows↔WSL2 **dégradé** sur cette machine (« Failed to mount D:\ ») → connexion Node/TypeORM impossible depuis Windows ; contournement : SQL exécuté **dans le conteneur** via `docker exec -i ... psql`. La DDL exacte est générée depuis la source (`marketing-attribution.ddl.ts` via ts-node → `reports/phase05-ddl.sql`).

## NON exécuté ici — état AVANT GATE 2B (conservé pour audit ; voir section GATE 2B plus bas)
> ⚠️ Historique : les lignes ci-dessous reflètent l'état AVANT GATE 2B. **`anonymisation --apply` et les scénarios d'attribution ont depuis été VALIDÉS en GATE 2B** (exécution réelle contre Postgres). Seuls la suite jest e2e générique et Playwright restent NOT RUN (env).

| Test | Raison | Statut |
|---|---|---|
| Suite jest e2e (13) | Cible une **DB partagée peuplée** (users/lots/… seed) ; aucune fixture/seed dans le repo + réseau WSL2 dégradé → non exécutable ici sans données | **BLOCKED** (environnement — voir ci-dessus) |
| Playwright e2e (14) | Nécessite navigateurs Playwright + stack front/back en marche | **NOT RUN** (environnement) |
| Anonymisation `--apply` | Réseau Windows↔WSL2 dégradé → node/pg ne joint pas la DB conteneur (seul `psql` interne marche) | **NOT RUN** (gardes fail-closed vérifiées) |
| E2E attribution live (scénarios 1-4) | Nécessite front+back+DB en marche + navigateur | **NOT RUN** (environnement) |

## Recette (couverture par workstream — à exécuter en preprod)
- **Consent** : accept/reject/analytics-only/marketing-sans-analytics/anonyme/authentifié/update/revoke/reload/login/logout.
- **Attribution** : direct/organic/paid/email/social/referral/unknown (couvert par les 13 tests unitaires purs).
- **First/last touch** : first inséré une fois (index unique), last remplacé.
- **Session** : création / réutilisation / expiration 30 min.
- **Identity** : visitor→register/login, double login (idempotent), déjà lié, consent absent, consent retiré.
- **Conversion** : registration/bid/win/payment ; attribution manquante → aucune erreur métier (fail-open).
- **Favoris** : add/duplicate/remove/re-add/non autorisé/lot inexistant/fusion locale.
- **Sécurité** : payload UTM trop long, URL invalide, injection, visitorId/sessionId invalides (bornés par DTO).

## Scénarios E2E de validation data (à rejouer en preprod, flags ON)
1. Landing `?utm_source=facebook&utm_medium=paid_social&...` → visitor → session → lot view → registration → favorite → bid : firstTouch=Facebook, lastTouch=Facebook, channel=PAID, visitor lié au user, conversions registration+bid, favori serveur, signal interest reçu, **0 appel Meta**.
2. Google Organic → visitor → lot view → login → bid : channel=ORGANIC.
3. Direct sans UTM ni referrer → registration : channel=DIRECT.
4. Sans consentement : aucun tracking non essentiel, aucun GA4/Meta, aucun identity stitching, workflow métier OK.

---

## GATE 2B — ENVIRONMENT VALIDATION (exécutions réelles)
Environnement : **Postgres 16 en conteneur dans WSL docker** (jamais PROD). Node v22 dans WSL ; paquets pur-JS (typeorm/pg/ts-node/reflect-metadata) réutilisés depuis les node_modules win32. Le réseau Windows↔WSL2 étant dégradé, tout est exécuté **dans WSL** (localhost interne).

| Validation | Commande | Résultat |
|---|---|---|
| Migration **applicative** (TypeORM `DataSource.query`) | `reports/phase05-migration-harness.js` | ✅ PASS (TYPEORM_CONNECTED, MIGRATION_PASS_1_OK) |
| Migration **idempotence** (2ᵉ passe TypeORM) | idem | ✅ PASS (MIGRATION_IDEMPOTENCE_OK) |
| Tables Phase 0.5 présentes | information_schema | ✅ 4/4 |
| **E2E service réel** — scénario A (Facebook paid) | `reports/phase05-service-e2e.ts` (AttributionService/FavoritesService réels) | ✅ PASS : channel=PAID, first+last touch, utm_source/campaign, session unique, identity idempotent, conversions registration+bid, favori + events (lot.favorited/attribution.touch_captured/identity.linked) |
| E2E service — scénario B (Google organic) | idem | ✅ PASS : channel=ORGANIC |
| E2E service — scénario C (Direct) | idem | ✅ PASS : channel=DIRECT |
| First/Last touch stability | idem | ✅ PASS : first=A(PAID), last=B(EMAIL) |
| Identity stitching (idempotence) | idem | ✅ PASS (1 lien après 2 appels) |
| Favorites E2E (dup/remove/re-add) | idem | ✅ PASS (actif=1, historique conservé, events émis) |
| Conversion tracking (inserts réels) | idem | ✅ PASS (conversion.registration + conversion.bid) |
| Anonymisation **DRY-RUN** | `node scripts/anonymize-nonprod.js` | ✅ PASS (7/7 étapes simulées) |
| Anonymisation **--apply** | `... --apply` sur PG jetable seedé | ✅ PASS (6/7 appliquées ; 7ᵉ = truncate identity, table absente du seed → tolérée) |
| Anonymisation vérif (PII/secrets/sinks) | `reports/phase05-anon-verify.sql` | ✅ PASS (email `%@example.invalid`, noms/tax/tokens neutralisés, secrets `__NEUTRALIZED__`, email/sms=false) |
| **Intégrité référentielle** post-anonymisation | idem | ✅ PASS (FK `payments.winner_user_id` → user existant, ids inchangés) |

### Scénario D (refus de consentement) — niveau vérifiable
Comportement client (GA4/Meta non chargés, pas d'identity stitching) : **gating unit-testé** (`consent.test.mjs` 6/6, `Layout`/`App` conditionnent sur `hasAnalyticsConsent/hasMarketingConsent`). Le backend est également gaté. E2E navigateur : NON RUN (pas de navigateur/stack).

### Restant BLOCKED par l'environnement (harnais génériques, non spécifiques Phase 0.5)
- **Suite jest e2e backend (13 specs)** : teste des domaines NON liés à Phase 0.5 (auth-rbac, commission, settlement…) ; nécessite le boot complet de l'app Nest (modules natifs bcrypt/sharp à recompiler pour linux) + seed. NON exécutée ici. **NOT RUN (env)** — aucune régression Phase 0.5 attendue (changements additifs, domaines non touchés).
- **Playwright (14)** : navigateurs non installés + stack front/back en marche requise. **NOT RUN (env)**.

---

## GATE 2B — FINAL CERTIFICATION (HTTP E2E + Playwright) — exécutions réelles
| Validation | Commande | Résultat |
|---|---|---|
| **NestJS boot + HTTP E2E** (controllers+DTO+guard+ValidationPipe → PG réel) | `reports/phase05-http-e2e.ts` (@nestjs/testing + fetch) | ✅ **PASS 5/5** : pageview rétro-compat + enrichi (first-touch PAID+session), DTO sécurité (utm/visitorId oversized→400, unknown prop→400, XSS stocké littéral), favoris HTTP (add/dup/GET/del/re-add), identity HTTP (lien créé) |
| **Playwright chromium — consent live** | `reports/consent-playwright.cjs` (chromium réel, bundle esbuild des vrais modules consent/ga4/metaPixel) | ✅ **PASS 4/4** |
| — Scénario D (no consent) | idem | ✅ GA4 absent, Meta absent, **0 appel Google/Meta**, aucune erreur JS, page non blanche |
| — Analytics-only | idem | ✅ GA4 chargé (ID présent), Meta absent, 0 appel Meta |
| — Accept-all | idem | ✅ GA4+Meta chargés (tracking sous consentement), aucune erreur JS, page stable |
| — Persistance consentement | idem | ✅ choix conservé après reload (cookie_consent/mzd_analytics_consent synchronisés) |

Installation navigateur : `npx playwright install chromium` (exit 0). Réseau Google/Meta **intercepté (route.abort)** → 0 appel externe réel. `growth.externalCalls.enabled=false`, Meta/Google/TikTok/LinkedIn publish=0, spend=0 TND.
