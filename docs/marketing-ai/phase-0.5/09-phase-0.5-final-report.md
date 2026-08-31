# Phase 0.5 — 09 — Rapport final (Data Foundation)

## Files created (backend)
- `src/database/migrations/marketing-attribution.ddl.ts` (DDL 4 tables + index)
- `src/modules/growth-engine/attribution/channel-classifier.ts` (+ `.spec.ts`)
- `src/modules/growth-engine/attribution/attribution-confidence.ts` (+ `.spec.ts`)
- `src/modules/growth-engine/attribution/attribution.service.ts`
- `src/modules/growth-engine/attribution/attribution-conversion.listener.ts`
- `src/modules/analytics/dto/pageview.dto.ts`
- `src/modules/favorites/{favorites.service.ts,favorites.controller.ts,favorites.module.ts,favorites.service.spec.ts}`
- `scripts/anonymize-nonprod.js`

## Files created (frontend)
- `src/lib/consent.js`, `src/lib/session.js`

## Files modified (backend)
- `src/database/migrations.service.ts` (import + boucle DDL, additif)
- `src/modules/growth-foundations/growth.constants.ts` (3 flags + 8 event types)
- `src/modules/growth-foundations/config/growth-config.service.ts` (3 getters)
- `src/modules/growth-engine/growth-engine.module.ts` (providers/exports Attribution)
- `src/modules/analytics/{analytics.module.ts,analytics.controller.ts}` (pageview étendu + /identity)
- `src/modules/growth-interests/growth-interests.constants.ts` (+3 signaux + poids)
- `src/modules/growth-interests/engine/interest-signal.service.ts` (+3 cases)
- `src/modules/lots/lots.service.ts` (émission `lot.viewed` sur vue distincte connectée)
- `src/app.module.ts` (FavoritesModule)

## Files modified (frontend)
- `src/lib/utm.js` (`getUtmForApi`, `getClickIds`)
- `src/components/common/CookieBanner.jsx` (branché sur consent.js)
- `src/Layout.jsx` (pageview enrichi + identity stitching)
- `src/App.jsx` (GA4/Meta gated par consentement + réactif)
- `src/pages/LotDetail.jsx` (favoris serveur + merge, repli localStorage)

## Migrations / Tables / Indexes
4 tables ADDITIVES : `growth_visitor_session`, `growth_attribution_touch`, `growth_identity_link`, `lot_favorites` + 11 index (dont index uniques partiels d'idempotence). Idempotent (`IF NOT EXISTS`). Conversions = réutilisation `growth_tracking_events` (ADR-003).

## API changes (toutes additives)
- `POST /api/analytics/pageview` : champs optionnels utm/session/referrer/gclid/fbclid (ancien contrat valide).
- `POST /api/analytics/identity` (Bearer) : identity stitching.
- `GET/POST/DELETE /api/favorites` + `POST /api/favorites/merge` (Bearer).

## Consent changes
Source de vérité unique `consent.js` (ESSENTIAL/FUNCTIONAL/ANALYTICS/MARKETING) + migration douce ; GA4/Meta/enrichissement/identity gated par consentement.

## Events added
`visitor.landing`, `lot.viewed`, `lot.favorited`, `lot.unfavorited`, `attribution.touch_captured`, `identity.linked` + régularisation `payment.defaulted`/`buyer.suspended` dans l'enum.

## Flags added (OFF par défaut)
`growth.attribution.enabled`, `growth.identityStitching.enabled`, `growth.favorites.enabled`.

## Tests added
`channel-classifier.spec.ts` (13), `attribution-confidence.spec.ts` (6), `favorites.service.spec.ts` (6). Tous PASS.

## Baseline vs final
- Backend tsc : PASS → PASS (0 erreur).
- **Frontend build (vite via CodeBuild, NON déployé)** : PASS (compile avec tous les changements front).
- Tests ciblés : 49 PASS (dont non-régression interests).
- **DB réelle (Postgres 16 en conteneur WSL)** : migration idempotente PASS (DDL rejouée 2×) + 6/6 assertions attribution/favoris PASS.
- Aucune table/colonne supprimée ; logique enchère/paiement/auth inchangée ; `growth.externalCalls.enabled=false` ; 0 appel externe ; 0 TND.

## Vérification environnement de test (prouvée)
- Repo : pas de docker-compose/testcontainers/pg-mem/.env.test ; e2e ciblent une DB partagée peuplée (`DB_*`, `NODE_ENV=production`). CI = `deploy.yml` seul.
- Docker Desktop éteint ; `dockerd` lancé dans WSL Ubuntu → Postgres 16 OK, mais **réseau Windows↔WSL2 dégradé** (« Failed to mount D:\ ») → TypeORM/Node depuis Windows ne joint pas la DB conteneur. Contournement : `docker exec -i psql` (sémantique DDL/SQL prouvée).
- **BLOCKED par l'environnement** (non par le code) : suite jest e2e (pas de seed/fixtures + réseau), Playwright (pas de navigateur), `anonymize --apply` (réseau), E2E attribution live (stack+navigateur).

## Security findings
Voir 07 : privacy-first (pas d'IP brute, pas de fingerprinting), consent-gated (front+back), DTO validés, SQL paramétré, fail-open, anonymisation fail-closed.

## Performance findings
Index sur visitor_id/session_id/user_id/lot_id/campaign_id/captured_at. Attribution/favoris/lot.viewed = fire-and-forget non bloquant. Aucun N+1 sur les chemins critiques (enchère/paiement inchangés). Redis NON requis (synchrone + event bus in-process ; outbox/queue activables plus tard).

## Known limitations
- Frontend build (vite) et Playwright e2e NON exécutés localement (OOM/navigateur) → validation via CodeBuild + preprod.
- Suite jest complète et migration réelle NON exécutées ici (DB de test requise) — idempotence garantie par construction (`IF NOT EXISTS`).
- Anonymisation `--apply` non exécuté (gardes vérifiées, DB non-prod requise).
- Rien n'est DÉPLOYÉ (gate = pas de mise en prod auto). Les nouvelles tables/flags restent inertes tant que les flags sont OFF.

## Rollback
- Feature flags OFF (défaut) → tout inerte.
- Migrations additives (aucun rollback destructif) ; tables vides supprimables manuellement si besoin.
- Réversion code : `git revert` des commits Phase 0.5 (branche `feat/pv-huissier-content`, non commité/déployé à ce stade).

---

## GATE 2B — Environment Validation (mise à jour)
Exécutions RÉELLES contre Postgres 16 (conteneur WSL docker, jamais PROD) ; tout exécuté dans WSL (réseau Windows↔WSL2 dégradé). Harnais : `reports/phase05-migration-harness.js`, `reports/phase05-service-e2e.ts`, `reports/phase05-anon-*.sql`.

**Convertis BLOCKED/NOT RUN → PASS (preuves réelles)** :
- Migration **applicative** via TypeORM DataSource + **idempotence** (2ᵉ passe) : PASS ; 4 tables présentes.
- **E2E service réel** (AttributionService/FavoritesService) : scénario A Facebook=PAID, B Google=ORGANIC, C Direct=DIRECT ; first/last touch (A→B) ; identity idempotent ; conversions registration+bid ; favoris dup/remove/re-add ; events Growth émis (lot.favorited/unfavorited, attribution.touch_captured, identity.linked).
- **Anonymisation** DRY-RUN + **--apply** sur PG jetable seedé : PII masquée, tokens/secrets neutralisés, sinks email/sms=false ; **intégrité référentielle FK préservée** (ids déterministes).

**Restant NOT RUN (environnement, harnais génériques non spécifiques Phase 0.5)** :
- Suite jest e2e backend (13 specs, domaines non-Phase-0.5) : nécessite boot app Nest (natifs bcrypt/sharp à recompiler linux) + seed.
- Playwright (14) : navigateurs + stack front/back requis.
- Scénario D navigateur : gating consentement unit-testé (front+back gated), E2E navigateur non exécuté.

**Sécurité externe (réaffirmée)** : `growth.externalCalls.enabled=false` ; Meta/Google/TikTok/LinkedIn publish = 0 ; spend = 0 TND ; conversions en SHADOW. Aucune donnée PROD utilisée (DB jetable). Aucun déploiement.

---

## GATE 2B — Final Certification (mise à jour finale)
Nouvelles preuves RÉELLES (exécutées) :
- **NestJS HTTP E2E** (`reports/phase05-http-e2e.ts`, @nestjs/testing + PG réel) : 5/5 — pageview rétro-compat + enrichi, DTO/sécurité (400 sur oversized/unknown, XSS littéral), favoris HTTP, identity HTTP. → NestJS boot + HTTP E2E = PASS.
- **Playwright chromium consent live** (`reports/consent-playwright.cjs`, bundle esbuild des vrais modules) : 4/4 — Scénario D (GA4/Meta absents, 0 appel, no error), analytics-only (GA4 seul), accept-all (GA4+Meta, stable), persistance reload. → Playwright + Scenario D + Consent live = PASS.
- Chromium installé via `npx playwright install chromium`. Réseau Google/Meta intercepté (0 appel externe réel).

**Historique audit** : items initialement BLOCKED (HTTP E2E, Playwright, anonymize --apply, scénarios attribution) → **tous validés en GATE 2B** via WSL/chromium. Restent hors-scope : suite jest e2e générique (13 specs domaines non-Phase-0.5, boot app complet requis) — non bloquant (§40).

**Statut final** : tous les critères Phase 0.5 = PASS (exécution réelle). External calls=0, spend=0 TND, aucun déploiement, flags OFF.
