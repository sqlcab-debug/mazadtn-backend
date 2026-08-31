# 00 — Audit de l'architecture existante (GATE 0)

> Projet **MazadTN** — plateforme tunisienne de ventes aux enchères en ligne.
> Objectif du chantier : faire évoluer MazadTN vers un **Marketing AI / Auction Growth Engine** propre au métier des enchères.
> **Ce document est un audit READ-ONLY. Aucun code métier n'a été modifié.** Date : 2026-08-30.

Légende de classification : **EXISTANT** · **PARTIEL** · **ABSENT** · **OBSOLÈTE** · **À RÉUTILISER** · **À REFACTORER** · **À NE PAS TOUCHER**

Dépôts audités :
- Backend : `C:\MazadTN-WSL\mazadtn-backend\mazadtn-backend`
- Frontend : `C:\MazadTN-WSL\mazadtn-base44\mazadtn`

---

## 1. Architecture générale

| Élément | Constat | Détail (fichier) |
|---|---|---|
| Backend | **EXISTANT** | NestJS 11 + TypeScript 5.7, Express (`package.json`). Bootstrap `src/main.ts`. |
| ORM / DB | **EXISTANT** | TypeORM 0.3 + `pg`, PostgreSQL **schéma `mazadtn`** (`src/app.module.ts:90-106`). Hybride : entités TypeORM + **SQL brut** (`dataSource.query`) majoritaire. |
| Frontend | **EXISTANT** | React 18 + Vite (SPA). **3 apps** via `VITE_APP_MODE` (`frontend`/`admin`/`supervisor`) — un seul codebase (`src/App.jsx:22`). |
| Modules/services | **EXISTANT** | ~55 modules NestJS (`src/modules/*`), pattern module/service/controller + entities. |
| API | **EXISTANT** | Préfixe global `api` (health exclu), `ValidationPipe` global (`whitelist/transform/forbidNonWhitelisted`) (`main.ts:124-133`). |
| Workers / jobs | **EXISTANT** | `@nestjs/schedule` (`ScheduleModule.forRoot`). Crons enchères `src/modules/cron/sales.cron.ts` (activation/clôture 30 s, réconciliation 5 min, dunning quotidien) + crons CRM/leads/growth/SEO. |
| Queues | **PARTIEL** | BullMQ (`@nestjs/bullmq`, `bullmq`) uniquement dans `growth-foundations` (`queue/`), **gaté OFF** (`GROWTH_WORKERS_ENABLED` + Redis requis) → inerte par défaut. |
| WebSockets | **EXISTANT** | Socket.IO (`bids.gateway.ts`, `websocket/auction.gateway.ts`). Adaptateur Redis `src/websocket/redis-io.adapter.ts` **gaté** `WS_REDIS_URL` → sinon in-memory mono-instance. |
| Cache | **PARTIEL** | Pas de `CacheModule`. Caches maison `Map` in-memory (commission `pricing/commission-rule-cache.service.ts`, flags growth 5 s). Objets S3 `Cache-Control max-age=1an`. |
| Stockage fichiers/images | **EXISTANT** | AWS S3 (`@aws-sdk/client-s3`), `src/modules/lot-photos/s3-uploader.ts` ; URLs publiques via **`media.mazadtn.com`** (CloudFront→S3) ; `sharp` optimise en WebP. Interceptor global réécrit anciennes URLs S3 (`src/common/interceptors/media-url.interceptor.ts`). |
| Services externes | **EXISTANT** | Brevo (CRM contacts), Twilio (SMS), nodemailer/SMTP (mails transactionnels), Google OAuth, Facebook (login + Lead Ads), Cloudflare Turnstile, AWS S3. |
| Environnements | **EXISTANT** | DEV/PREPROD/PROD (voir mémoire `dev-preprod-architecture`). Déploiement AWS ECS Fargate eu-west-3, ECR, CloudFront `E2HYH692MTPULH`. |
| Configuration | **EXISTANT** | `@nestjs/config` global (`.env`) + lecture `process.env` directe + `app_settings` en DB (`src/modules/settings`). |
| Secrets | **EXISTANT / À SURVEILLER** | Injectés via env ECS / Secrets Manager (task-def) ; certains (SMTP/Twilio/Brevo) en repli DB `app_settings`. **Aucun secret hardcodé** trouvé. Validation fail-fast prod (`src/config/security.config.ts`). |
| Migrations | **EXISTANT / À RÉUTILISER** | `src/database/migrations.service.ts` (boot `OnApplicationBootstrap`, `MigrationRunner` + table `schema_migrations`). **Additives & idempotentes** (`IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `DO $$ EXCEPTION`). `MIGRATIONS_STRICT` optionnel. |

**Bootstrap sécurité (`main.ts`)** : helmet (optionnel + fallback manuel CSP/HSTS), compression, CORS (`ALLOWED_ORIGINS`), rawBody (webhook FB HMAC), `GET /health` public.

**Providers globaux (`app.module.ts:162-191`)** : `JwtAuthGuard` (deny-by-default, `@Public()` requis pour ouvrir), `ProxyThrottlerGuard` (rate-limit IP réelle), `PresenceInterceptor` (last_seen_at), `MediaUrlInterceptor` (réécriture S3→media), `SecurityRiskGuard` (monitor-only). `MigrationsService`.

**Points de vigilance architecture** :
- `synchronize:true` **hors production** uniquement ; prod = migrations idempotentes seules.
- Fichiers hérités : `src/app.module_old.ts`, `src/main_old.ts`, nombreux `*.bak.*` (dont `auth.service.ts.bak.*`) → **OBSOLÈTE**, hygiène/surface de fuite à nettoyer (hors scope Marketing AI).

---

## 2. Audit métier

| Modèle / workflow | Constat | Source |
|---|---|---|
| Auction / Sale | **EXISTANT** | `sales` (status, starts_at/ends_at, sale_type, is_featured, seller_id, created_by, assigned_bailiff_id, commission_override_*) — `sales/entities/sale.entity.ts`. Cron activation/clôture `cron/sales.cron.ts`. |
| Lot | **EXISTANT** | `lots` (title, description, category_id, starting/reserve/current_price, image_url, location_*, starts/ends_at, view_count, bid_count, buyer_fee_percent, status) — `lots/entities/lot.entity.ts`. |
| Category | **EXISTANT** | `categories` arbre parent/enfant, multilingue (name_fr/ar/en, code) — `categories/entities/category.entity.ts`. |
| Seller | **EXISTANT** | `sellers` (company_name, tax_id, activity, address, manager_*, logo_url, tax_card_url, display_name) — colonnes ajoutées par ALTER dans `sellers/sellers.controller.ts`. |
| Buyer / Winner | **EXISTANT** | `payments.winner_user_id/name/email` ; `sale_registrations.buyer_*`. |
| Bid | **EXISTANT** | `bids` (bidder_user_id, amount, is_proxy, max_proxy_amount, status, bid_time) — proxy/auto-bid inclus. WebSocket temps réel. |
| Payment | **EXISTANT** | `payments` (adjudication_price, commission_*, vat_amount, total_amount, status, deadline, relance_count). |
| Financial settlement | **EXISTANT** | `financial_settlements` (commission HT/TVA/TTC, huissier, net vendeur, LOCKED immuable) — source comptable. |
| Delivery / retrait | **EXISTANT** | Code de retrait (`PICKUP_CODE_ENABLED`), validation livraison. |
| Notification / Email | **EXISTANT** | SMTP nodemailer (`email/email.service.ts`), ~15 templates HTML codés en dur, kill-switch `EMAIL_SEND_ENABLED`. |
| SMS | **EXISTANT** | Twilio + HTTP générique (`sms/sms.service.ts`), gate `sms.enabled`. |
| User / Admin | **EXISTANT** | `users` (rôle, status, ville/pays, last_seen_at, is_email/phone_verified, acquisition_source). Rôles : super_admin, admin, supervisor, moderator, bailiff, seller, buyer, guest. |
| Images / documents | **EXISTANT** | `lot_photos`, `documents`, `legal-documents` (S3 + hash-chain). |
| Favoris / watchlist | **PARTIEL** | Cœur LotDetail = `localStorage` uniquement ; page `/favoris-encheres` server-backed. **Pas de table `favorites` avec compteur par lot.** |
| Vues de lots | **EXISTANT** | `lots.view_count` (distinct) + table `lot_views(lot_id, viewer_key)` PK — **pas de user_id fiable, pas d'historique temporel**. |
| Historique navigation | **ABSENT** | Aucun parcours visiteur multi-page relié. |
| Analytics | **EXISTANT** | `analytics` module (voir §3). |
| Tracking | **PARTIEL** | UTM capté côté client (`src/lib/utm.js`, localStorage first-touch) mais **jamais envoyé au backend / jamais stocké**. |
| SEO | **EXISTANT** | sitemap + prerender bots + JSON-LD/OG (voir §3). |
| CRM | **EXISTANT** | `crm_client_profiles` + scoring + Brevo (voir §3). |
| Alertes utilisateur | **EXISTANT** | `user_alerts` (catégories + mot-clé), digests e-mail réels. |

---

## 3. Audit Marketing / Growth / Analytics / IA existant

### 3.1 Growth Engine — **EXISTANT (architecture) / SHADOW-OFF (runtime)** — À RÉUTILISER

Découverte majeure : MazadTN possède **déjà un « Growth Engine » très complet** (11 modules NestJS, ~22 tables `growth_*`), **architecturalement prêt mais désactivé + shadow par défaut** — il calcule et journalise mais **n'effectue aucune action externe** tant qu'un admin (avec MFA) ne bascule pas les flags.

| Module | Rôle | État runtime |
|---|---|---|
| `growth-foundations` | Event bus, outbox durable, BullMQ, Redis, idempotence, replay, audit, **registre de flags** (`config/growth-config.service.ts`) | infra live ; workers OFF |
| `growth-engine` | Registry (schémas d'events, matrice priorité 11 events P0 tous `shadow`, **catalogue 19 KPI** dont `email_open_rate`, `campaign_conversion_rate`, `cac/ltv_placeholder`), wiring business→growth, **tracking** (destinations META_PIXEL/META_CAPI/GA4/BREVO **is_enabled=false**), **campaigns** (ACTIVE bloqué sans `externalCalls`), **segmentation** (12 segments SQL), consent, product-feed, governance + kill-switch | **OFF + shadow** |
| `growth-alerts` | Smart Alerts (16 types, quiet-hours, frequency-capping) | shadow, **n'envoie rien** |
| `growth-interests` | Interest Graph (scores catégorie/région/vendeur, décroissance) — **dérivé de bids/payments, ignore les vues** | shadow |
| `growth-recommendations` | Reco lots/sales, **scorer heuristique** (`heuristic-scorer`, PAS d'IA) | shadow / internal-only |
| `growth-recommendations-activation` | Consumers shadow homepage/alertes, exposure log, feedback, quality | `RECO_SHADOW_ONLY=true` |
| `growth-placements` | Placement Engine (emplacements dynamiques + télémétrie) | OFF → renvoie disabled |
| `growth-experiments` | Feature flags / A-B déterministe, traffic splitter, guardrails | shadow (control) |
| `growth-seo` | SEO Intelligence (drafts landing pages catégorie/ville/vendeur, scoring, meta, JSON-LD, sitemaps) — **calcule, ne publie rien** | shadow (cron 4h) |
| `growth-readiness` | Canary policy, pipeline validation, rollback drill | ops tooling |

**Mécanisme de flags** : `POST /api/admin/growth/flags` (ADMIN + **MFA** + audit + invalidation cache), lecture `GrowthConfigService.flag()` (défaut `false`, `monitorOnly=true`). Boot-gates ENV (`GROWTH_WORKERS_ENABLED`, `GROWTH_REDIS_*`). UI admin `src/components/admin/growth/*` (17 panneaux **LECTURE SEULE / SHADOW**).

### 3.2 Analytics — **EXISTANT (live)** — À RÉUTILISER
`src/modules/analytics/analytics.service.ts` : table `page_views` (page, browser, `visitor_id`=mzd_vid, géo pays/ville dérivée IP — **IP brute jamais stockée**). `getStats` : visiteurs jour/mois, en-ligne, utilisateurs connectés, revenus commission/mois, répartition pays/ville/navigateur. `getPublicStats` (site vitrine). **Pas de funnel/cohorte/rétention en prod.**

### 3.3 CRM + Leads — **EXISTANT (live, gaté)** — À RÉUTILISER
- CRM : `crm_client_profiles` (status PROSPECT/ACTIVE/VIP/BLACKLIST, risk/loyalty/trust, totals bids/achats/CA, impayés, tags), auto-enrôlement, cron 3h, scoring déterministe (`crm-scoring.service.ts`).
- **Brevo** : sync contacts v3 (`crm-brevo.service.ts`), gate `BREVO_SYNC_ENABLED` fail-closed. **Seule vraie synchro contacts marketing.**
- **Leads / Facebook Lead Ads** : webhook HMAC (`facebook-webhook.controller.ts`) + import (`lead-import.service.ts`), gates `LEAD_IMPORT_ENABLED` / `FB_LEADGEN_WEBHOOK_ENABLED` (OFF défaut).

### 3.4 Email / SMS / SEO / Social — **EXISTANT (live)**
- Email transactionnel SMTP (~15 templates codés en dur, **pas de builder newsletter**). SMS Twilio/HTTP. Alertes lots (digests réels).
- SEO : `sitemap` dynamique + `prerender` bots (OG + Twitter + JSON-LD Product/Offer/ItemList/Breadcrumb + canonical slug). Frontend `SEO.jsx` (react-helmet-async) + helpers JSON-LD `schemaAuctionLot` etc.
- Partage social : bouton Facebook `sharer.php` sur LotDetail, URL canonique = og:url.

### 3.5 Tracking / Attribution / UTM — **PARTIEL → effectivement ABSENT en prod** — RED
- Côté client : `utm.js` capte les UTM en localStorage **mais ne les transmet jamais**. `ga4.js` + `metaPixel.js` présents mais **inertes** (aucun `VITE_GA4_MEASUREMENT_ID` / `VITE_META_PIXEL_ID` dans les `.env` audités → aucun script chargé).
- Côté serveur : destinations pixel/GA4/Meta = **catalogue shadow `is_enabled=false`**. `users.acquisition_source` (canal grossier des leads) = seul champ proche d'une attribution.
- **Aucune table de source de trafic / referrer / UTM / gclid-fbclid / attribution de conversion.** Pas d'entonnoir visiteur→inscription→enchère→achat.

### 3.6 IA / LLM — **ABSENT (aucun LLM)** — RED
- **Aucun** provider IA (`openai`/`anthropic`/`langchain`/gemini/…), aucune génération de texte/contenu/image, aucun embedding, **aucune abstraction AIProvider**.
- Seul « IA-ish » : **OCR Tesseract.js** local (fra+ara) sur carte fiscale (`integrations/integrations.controller.ts`), route base44-compatible, durcie SSRF.
- `growth.ai.enabled` + queue `ai` + KPI = **placeholders**, aucun chemin de code n'appelle une IA.

### 3.7 Fraude / Sécurité applicative — **EXISTANT (monitor-only)**
- `fraud-control` : 8 détecteurs read-only (shill bidding, multi-comptes téléphone partagé, impayés…) → écrit `fraud_alerts`, ne mute rien.
- `security-engine` : moteur de risque V1 **monitor-only** (jamais bloquant, fail-open).

---

## 4. Matrice des données exploitables par une IA Marketing

| Donnée | Disponible | Source (table.colonne / fichier) | Qualité | Exploitable IA |
|---|---|---|---|---|
| Titre lot | oui | `lots.title` | Bon (NOT NULL) | oui |
| Description lot | partiel | `lots.description` | Souvent vide/hétérogène | limité |
| Catégorie (arbre) | oui | `lots.category_id`→`categories` | Propre, multilingue | oui |
| Prix départ | oui | `lots.starting_price` | Généralement rempli | oui |
| Prix réserve | partiel | `lots.reserve_price` | Souvent NULL | limité |
| Prix courant/final | oui | `lots.current_price` / `payments.adjudication_price` / `financial_settlements` | Fiable (lots vendus) | oui |
| Images | oui | `lot_photos.url` + `lots.image_url` | Double stockage | oui |
| Localisation/gouvernorat | partiel | `lots.location_city/_governorate` | Texte libre non normalisé | limité |
| Dates vente | oui | `lots.starts_at/ends_at`, `sales.*` | Fiable | oui |
| Nb vues | oui | `lots.view_count` (+ `lot_views`) | Distinct par viewer_key, **pas d'historique temporel** | oui/limité |
| Favoris/watchlist | **non** | Aucune table | — | non |
| Alertes/recherches sauvées | partiel | `user_alerts` (catégories+mot-clé) | Proxy d'intérêt | limité |
| Nb enchères/lot | oui | `lots.bid_count` / `bids` | Fiable | oui |
| Enchérisseurs uniques/lot | partiel | `COUNT(DISTINCT bids.bidder_user_id)` | Non stocké, calculable | oui (dérivé) |
| Détail enchères | oui | `bids` (proxy inclus) | Complet | oui |
| Gagnant | oui | `payments.winner_*` / `bids.status='winning'` | Fiable | oui |
| Vendeur | oui | `sellers.*` | Colonnes ad-hoc, nullable | oui |
| Acheteur | oui | `payments.winner_user_id`, `sale_registrations.buyer_*` | Fiable | oui |
| Commission / override | oui | `sales.commission_override_*`, `lots.buyer_fee_percent`, `commission_snapshots` | Gelé à publication | oui |
| Paiements | oui | `payments.*` | Complet | oui |
| Règlement financier | oui | `financial_settlements.*` (LOCKED) | Immuable, comptable | oui |
| User : date inscription | oui | `users.created_at` | Fiable | oui |
| User : ville/gouvernorat | partiel | `users.city/country` | Texte libre, non normalisé | limité |
| User : rôle | oui | `users.role/status` | Fiable | oui |
| User : dernière activité | oui | `users.last_seen_at/last_login_at` | Bon (récence) | oui |
| User : vérif email/tel | oui | `users.is_email/phone_verified` | Fiable | oui |
| User : source acquisition | partiel | `users.acquisition_source` | NULL pour inscription classique | limité |
| Analytics page_views | partiel | `page_views` (page, visitor_id, géo, visited_at) | **Pas de referrer/UTM/user_id** | limité |
| **Source trafic / referrer / UTM** | **non** | Aucune | — | **non** |
| **Attribution / conversion** | **non** | Aucune (visiteur↔achat non reliés) | — | **non** |
| CRM profil / scoring | oui | `crm_client_profiles`, `crm-scoring.service.ts` | Riche, déterministe | oui |
| Segments | partiel | `growth_segments`/`growth_user_segments` | Shadow / non activé | limité |
| Signaux d'intérêt (growth) | partiel | `growth_interest_scores` | Dérivé bids/payments, **ignore vues** | limité |
| Tracking marketing (Meta/GA4/Brevo) | partiel | `growth_tracking_events/_destinations` | **Shadow, aucun appel réel** | non |
| Campagnes | partiel | `growth_campaigns/_steps/_events` | Squelette shadow | limité |
| Avis vendeurs | oui | `seller_reviews` | Utilisé par scoring | oui |
| Consentement (ads/email/sms) | oui | `growth_consent_history` (IP/UA hashés) | Gate légal | oui |

**Constats clés** : (1) **trou d'attribution majeur** (aucun lien visiteur→conversion, pas d'UTM/canal payant) ; (2) **socle transactionnel fort** (bids/payments/settlements/CRM) → RFM/segmentation post-achat ; (3) **signaux d'intention faibles** (vues sans user_id, pas de favoris) ; (4) infra growth présente mais **inerte**.

---

## 5. Audit RGPD / Sécurité

### Sécurité / RBAC — **EXISTANT (solide)**
- Auth JWT Passport (`jwt.strategy.ts`), HS256, `ignoreExpiration:false`, rejet des tokens `mfa_pending` (anti-bypass MFA). bcrypt 12 rounds.
- **Deny-by-default** : `JwtAuthGuard` global, `@Public()` explicite requis.
- RBAC : `@Roles()` + `RolesGuard` (`security/`), `super_admin` bypass, alias `huissier/auctioneer→bailiff`. **216 `@Roles()` sur 55 controllers**. Contrôleurs admin dédiés par domaine.
- MFA TOTP (speakeasy), secrets AES-256-GCM (`MFA_ENCRYPTION_KEY`). Admin IP whitelist (off/log/enforce).
- Anti-bot Turnstile (fail-open configurable, PII hashée). SSRF durci (`integrations.controller.ts`, testé e2e). Rate-limit `ProxyThrottlerGuard`.
- **Aucun secret hardcodé** (ancien littéral dev supprimé). Secrets via env/Secrets Manager (+ repli `app_settings` pour SMTP/Twilio/Brevo).
- Audit : `activity-logs` avec **hash-chain inviolable** (`payload/previous/current/integrity_hash`), snapshots before/after, IP, UA, request_id.

### RGPD / Vie privée — **EXISTANT (globalement conforme)**
- Consentement marketing par canal (`growth-engine/consent/consent.service.ts`, opt-in défaut false, historique immuable, IP/UA **hashés SHA-256**). CGV : `user_cgv_acceptances.ip_address` **en clair** (preuve légale, intentionnel).
- Tracking visiteur **anonyme** (`mzd_vid` random, non lié à l'identité) ; `page_views` sans IP brute (géo offline `geoip-lite`).
- **Aucune donnée personnelle envoyée à un provider IA** (OCR local uniquement).
- Bannière cookies `CookieBanner.jsx` **non câblée** au chargement des scripts analytics (`cookie_consent` ≠ `mzd_analytics_consent`) → **PARTIEL** à corriger si activation tracking.
- **Aucun outil d'anonymisation DEV/PREPROD** trouvé dans le code (`anonymi*` = 0 hit) → **ABSENT** (à créer si datasets réels dupliqués).

### Points d'attention pour le Marketing AI
- Toute exploitation d'audiences/retargeting devra **passer par `ConsentService.hasConsent(userId,'ads')`** (déjà en place, à réutiliser).
- Câbler la bannière cookies au consentement analytics avant toute activation pixel/GA4.
- Ne jamais transmettre de PII (email/tél/adresse/CIN/fiscal) à un futur provider IA sans minimisation/hachage.

---

## 6. Tests — baseline AVANT modification

> Aucun test n'a été exécuté localement (plusieurs e2e nécessitent une DB de test → échecs trompeurs). Signal vert autoritatif = pipeline CodeBuild (dernier déploiement backend:507 / admin:212 / www:390 réussi le 2026-08-30). Comptages authoritatifs (hors `node_modules` et `.claude/worktrees`).

| Cible | Résultat |
|---|---|
| **Build backend (tsc `--noEmit`)** | ✅ **PASS** (exit 0, 0 erreur) — exécuté ce jour |
| **Build frontend** | ✅ PASS (via CodeBuild cloud ; build local vite déconseillé — OOM connu). Non ré-exécuté localement. |
| Tests unitaires backend | **125** `*.spec.ts` (106 `src/` + 19 `tests/`) — jest inline `package.json` |
| Tests e2e backend | **13** `*.e2e-spec.ts` (`test/jest-e2e.json`) — incl. `auth-rbac`, `security-ssrf`, `commission-*`, `financial-settlement`, `crm-admin` |
| Tests unitaires frontend | **16** (`node:test`) — ⚠️ **non câblés à un script npm** (lançables via `node --test`) |
| Tests e2e frontend | **14** Playwright (8 configs, baselines visuelles) |
| **Total fichiers de test** | **~168** |

Couverture notable : sécurité/crypto/JWT, RBAC (crm/fraud/support/bailiff), anti-fraude, légal/audit hash-chain, commission/pricing, bids/KYC, **~40 specs growth (shadow)**.

---

## 7. Synthèse — Réutilisable / Manquant / Risques

### À RÉUTILISER (fondations déjà là)
- **Growth Engine complet** (foundations/engine/alerts/interests/reco/placements/experiments/seo/readiness) — infra events/outbox/queue/flags/consent/governance/kill-switch **déjà conçue pour le human-in-the-loop et le shadow**. → socle idéal du Marketing AI.
- Registre de **flags + MFA + audit** (`growth-admin.controller.ts`) et pattern kill-switch fail-closed.
- Analytics live, CRM + scoring + Brevo, Leads/FB, Email/SMS, SEO (sitemap/prerender/JSON-LD), segmentation SQL (shadow), catalogue KPI.
- Consentement par canal (`ConsentService`), audit hash-chain, RBAC, SSRF, migrations idempotentes.

### MANQUANT (RED — à construire)
- **Abstraction AIProvider** (generateText/structured/analyzeLot/…) + prompts versionnés + validation schéma + timeout/retry/rate-limit/coût/fallback. **Aucun LLM aujourd'hui.**
- **Génération de contenu marketing** (multicanal FB/IG/TikTok/LinkedIn/SEO/Email, scripts vidéo, variantes A/B).
- **Marketing Readiness Score** explicable (déterministe + explication IA).
- **Modèle d'attribution / tracking UTM bout-en-bout** (impression→click→visite→inscription→enchère→achat→commission) + capture UTM côté serveur.
- **Campaign Manager réel** (cycle DRAFT→…→PUBLISHED, budget guard TND, DRY-RUN, connecteurs Meta/TikTok/Google/LinkedIn en adapters).
- **Recommendation/Decision engine** exploitant vues + favoris (favoris serveur à créer).
- Câblage bannière cookies ↔ consentement analytics ; anonymisation DEV/PREPROD.

### RISQUES
- **Attribution impossible en l'état** : sans UTM serveur + lien visiteur↔user, tout ROAS/CAC serait fabriqué → afficher **N/A**, jamais 0.
- **Publication externe = dépense réelle** : garder `EXTERNAL_PUBLISHING=OFF` par défaut, DRY-RUN obligatoire, budget guard, approbation admin (MFA).
- Qualité données : descriptions/localisation hétérogènes → le scoring et la génération devront gérer le manque.
- Ne pas créer un `MarketingService` monolithique : **réutiliser le découpage modulaire growth**.
- Hygiène : fichiers `*.bak.*` / `*_old.ts` (hors scope mais à nettoyer).
- Redis non provisionné en prod (BullMQ growth inerte) → un pipeline asynchrone Marketing AI nécessitera Redis ou un repli.

---

## Annexe — variables d'environnement notables (backend)
Flags/kill-switches marketing-adjacents : `BREVO_SYNC_ENABLED`, `LEAD_IMPORT_ENABLED`, `FB_LEADGEN_WEBHOOK_ENABLED`, `CRM_AUTO_SYNC_ENABLED`, `EMAIL_SEND_ENABLED`, `GROWTH_WORKERS_ENABLED`, `GROWTH_OUTBOX_RELAY_ENABLED`, `GROWTH_REDIS_*`, `MEDIA_BASE_URL`, `MEDIA_REWRITE_ENABLED`, `TURNSTILE_*`. Flags frontend : `VITE_META_PIXEL_ID`, `VITE_GA4_MEASUREMENT_ID` (tous deux **non renseignés** → inertes).
