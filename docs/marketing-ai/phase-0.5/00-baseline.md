# Phase 0.5 — 00 — Baseline (avant modification)

> Relevé factuel de l'état AVANT toute modification de la Phase 0.5. Date : 2026-08-30. Branche : `feat/pv-huissier-content` (HEAD `eb7a7e6`).

## Builds
| Cible | Commande | Résultat baseline |
|---|---|---|
| Backend typecheck | `npx tsc -p tsconfig.build.json --noEmit` | ✅ **PASS** (exit 0, 0 erreur) — exécuté 2026-08-30 |
| Backend build complet | `npm run build` (`tsc` + copy-assets) | non réexécuté (tsc = PASS ; postbuild = copie d'assets, non bloquant) |
| Frontend build | `npm run build` (vite) | ✅ via CodeBuild cloud (dernier déploiement www:390 ce jour). Build local vite déconseillé (OOM connu) → non réexécuté localement. |

## Tests (comptages — non exécutés, plusieurs e2e requièrent une DB de test)
| Suite | Compte | Runner |
|---|---|---|
| Backend unit `*.spec.ts` | 125 (106 `src/` + 19 `tests/`) | jest (config inline `package.json`) |
| Backend e2e `*.e2e-spec.ts` | 13 | jest (`test/jest-e2e.json`) |
| Frontend unit | 16 | `node:test` (⚠️ non câblé à un script npm) |
| Frontend e2e | 14 Playwright (8 configs) | `npm run test:e2e` |

Signal vert autoritatif = pipeline CodeBuild (backend:507 / admin:212 / www:390 déployés ce jour).

## Tables existantes pertinentes (schéma `mazadtn`)
- Analytics : `page_views` (page, browser, visitor_id, country_code, country, city, visited_at).
- Growth : ~22 tables `growth_*` (dont `growth_tracking_events`, `growth_tracking_destinations`, `growth_interest_scores/_profiles/_events`, `growth_segments/_user_segments`, `growth_consent_history`, `growth_marketing_consents`, `growth_campaigns*`).
- Métier : `lots`, `bids`, `payments`, `financial_settlements`, `users`, `sellers`, `sale_registrations`, `lot_views`.
- **Absent** : aucune table de session visiteur, touchpoint UTM, identity link, favoris serveur.

## Routes existantes pertinentes
- `POST /api/analytics/pageview` (public) — payload `{page, visitorId}`.
- `POST /api/analytics/heartbeat`, `GET /api/analytics/stats|online-visitors|online-users|public-stats` (admin sauf heartbeat).
- Growth admin `/api/admin/growth/*` (ADMIN+MFA), consent `/api/...` (via ConsentService).
- **Absent** : endpoints favoris serveur (`/favoris-encheres` lit une vue mixte), endpoints attribution.

## Flags existants (extrait)
`growth.enabled` (OFF), `growth.monitorOnly` (ON=shadow), `growth.tracking.enabled` (OFF), `growth.interests.enabled` (OFF), `growth.consent.enabled` (OFF), `growth.externalCalls.enabled` (OFF, master appels externes), `growth.ai.enabled` (OFF). Boot-gates ENV `GROWTH_WORKERS_ENABLED`/`GROWTH_REDIS_*` (absents → OFF).

## État consentement existant
- Backend : `ConsentService` (canaux email/sms/whatsapp/push/profiling/ads), tables `growth_marketing_consents` + `growth_consent_history` (IP/UA hashés). `hasConsent(userId, channel)`.
- Frontend : `CookieBanner.jsx` (`localStorage.cookie_consent`) **non relié** au chargement GA4/Meta ni à `mzd_analytics_consent`.

## État analytics existant
- Tracking first-party anonyme (`page_views`, `visitor_id` = `mzd_vid`), géo offline `geoip-lite`, **IP brute jamais stockée**.
- UTM captés côté client (`src/lib/utm.js`, first-touch localStorage 30j) **mais jamais transmis au backend**.
- GA4 (`ga4.js`) et Meta Pixel (`metaPixel.js`) présents mais **inertes** (IDs absents).

## Garanties de sécurité à préserver (baseline)
- Aucune table/colonne supprimée ; logique enchère/paiement inchangée ; `growth.externalCalls.enabled=false` ; aucun appel Meta/Google/TikTok/LinkedIn ; dépense = 0 TND.
