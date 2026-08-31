# 01 — Gap Analysis — Marketing AI / Auction Growth Engine (GATE 1)

> Conception uniquement. **Aucun code, aucune migration, aucun module créé.** Basé sur la baseline validée du GATE 0 + extraction précise des schémas Growth. Date : 2026-08-30.
> Principe directeur imposé : **EXTEND BEFORE CREATE** — une seule plateforme (« MazadTN Growth Platform »), pas de second écosystème marketing parallèle.

Légende : **GREEN** = existe, réutilisable quasi tel quel · **ORANGE** = existe, à étendre · **RED** = absent · **BLUE** = volontairement différé.

---

## Executive Summary

MazadTN dispose déjà d'un **Growth Engine industriel** (11 modules `growth-*`, ~22 tables `growth_*`) conçu pour le **human-in-the-loop** : event bus + outbox + queue abstraction + flags (toggle admin **MFA + audit**) + consent par canal + governance + kill-switch + shadow-mode par défaut. Les briques marketing structurantes (campaigns, segmentation, tracking destinations, interests, recommendations, alerts, SEO, placements, experiments, readiness) **existent mais sont OFF/shadow**.

La conclusion centrale du GATE 1 est double :
1. **Il ne faut RIEN recréer en parallèle.** Presque toutes les capacités marketing demandées correspondent à un module Growth existant à **étendre**. Les seuls composants réellement neufs sont : **l'abstraction AIProvider + prompt registry**, la **génération de contenu**, le **modèle d'attribution/UTM/identity-stitching**, les **favoris serveur**, les **extensions Campaign (creatives/budget/schedule/approval/external-refs)** et l'**anonymisation DEV/PREPROD**.
2. **La fondation data doit précéder l'IA.** Le défaut structurel n°1 est l'**absence totale d'attribution** : les UTM sont captés côté client (`src/lib/utm.js`) mais **jamais transmis** ; le payload de tracking (`growth_tracking_events`) **ne contient aucun champ utm/source/referrer/campaign/creative** ; la chaîne visiteur→user→bidder→winner→payment→commission **n'est pas reliée**. Générer du contenu IA « prêt à diffuser » sans pouvoir mesurer un seul euro de ROAS produirait des métriques fabriquées — exactement ce que les règles interdisent.

**Verdict anticipé : GO PHASE 0.5 — DATA FOUNDATION** (détails §Verdict).

---

## Current Assets — composants Growth réutilisables

| Bloc | Fichiers clés | Réutilisable pour |
|---|---|---|
| Event bus + `emitGrowth` | `src/common/growth-events.ts`, `growth-foundations/events/*` | Ingestion de tous les signaux marketing (déjà émis : bid.placed/outbid, payment.*, user.registered, sale.published, lot.activated, user_alert.matched) |
| Outbox durable + Queue (BullMQ) | `growth-foundations/outbox/*`, `queue/*` | Publication asynchrone fiable (campagnes, appels IA batch) — activable plus tard |
| Flags + toggle admin | `growth-foundations/config/growth-config.service.ts`, `growth-admin.controller.ts` (ADMIN+**MFA**+audit) | Tous les feature flags Marketing AI (30 flags `growth.*` déjà définis, dont `growth.ai.enabled`, `growth.campaigns.enabled`, `growth.tracking.enabled`, `growth.externalCalls.enabled`) |
| Consent par canal | `growth-engine/consent/consent.service.ts` (email/sms/whatsapp/push/profiling/**ads**), `growth_marketing_consents`, `growth_consent_history` | Gate légal RGPD de tout tracking/audience/retargeting |
| Governance + kill-switch | `growth-engine/governance/*` | Arrêt d'urgence global |
| Campaigns (squelette) | `growth-engine/campaigns/campaigns.service.ts`, tables `growth_campaigns/_steps/_events/_audit` | Base du Campaign Manager (ACTIVE déjà bloqué sans `externalCalls`) |
| Segmentation | `growth-engine/segmentation/segmentation.service.ts` (12 segments SQL), `growth_segments/_user_segments/_rules` | Campaign Audiences |
| Tracking destinations | `growth-engine/tracking/tracking.service.ts` (META_PIXEL/META_CAPI/GA4/BREVO/INTERNAL, tous `is_enabled=false`) | Sorties analytics/ads (à activer sous consentement) |
| Interest Graph | `growth-interests/engine/interest-signal.service.ts`, `growth_interest_scores/_profiles` | Audience Intelligence (à étendre aux vues/favoris) |
| Recommendations | `growth-recommendations/{engine,scoring}` (`RecommendationScorer` interface + `heuristic-v1`) | Decision engine (à étendre : rules + evidence + explication LLM) |
| Alerts (rule engine) | `growth-alerts/engine/alert-rule-engine.service.ts` (16 types, quiet-hours, frequency-capping) | Rule Engine auction-growth (HIGH_TRAFFIC_LOW_BIDDERS…) |
| SEO Intelligence | `growth-seo/engine/seo.service.ts` | Génération SEO (à brancher sur AIProvider) |
| Readiness/ops | `growth-readiness/*` | Go/No-Go rollout, canary, rollback drill |
| Analytics live | `analytics/analytics.service.ts`, `page_views` | Base tracking first-party (à étendre : utm/referrer/session) |
| CRM + Brevo | `crm/*`, `crm-brevo.service.ts` | Audiences email, sync contacts |
| Admin Growth UI | `src/components/admin/growth/*` (17 panneaux shadow) | Decision Center (à étendre) |

---

## Capability Matrix

| Capacité | État | Module porteur (existant) | Action |
|---|---|---|---|
| Growth Foundations (events/outbox/queue) | **GREEN** | growth-foundations | Keep |
| Feature Flags | **GREEN** | growth-foundations/config | Keep (ajouter clés) |
| MFA approval (toggle) | **GREEN** | growth-admin.controller | Keep (réutiliser pour approbation campagne) |
| Audit trail (hash-chain) | **GREEN** | activity-logs + versioning | Keep |
| Kill Switch | **GREEN** | growth-engine/governance | Keep |
| Consent Management (backend) | **GREEN** | growth-engine/consent | Keep |
| Segmentation | **GREEN** | growth-engine/segmentation | Keep (→ audiences) |
| CRM / Brevo / FB Lead Ads | **GREEN** | crm, leads | Keep |
| SMTP / SMS Twilio | **GREEN** | email, sms | Keep |
| Analytics / Page Views | **ORANGE** | analytics | Étendre (utm/referrer/session/user link) |
| Growth Interests | **ORANGE** | growth-interests | Étendre (ingérer vues + favoris) |
| Growth Recommendations | **ORANGE** | growth-recommendations | Étendre (rules + evidence + confidence + LLM explanation) |
| Growth Alerts (rule engine) | **ORANGE** | growth-alerts | Étendre (règles auction-growth) |
| Growth SEO | **ORANGE** | growth-seo | Étendre (brancher AIProvider) |
| Growth Placements | **GREEN** | growth-placements | Keep (canaux internes) |
| Growth Experiments | **GREEN** | growth-experiments | Keep (A/B contenu) |
| Growth Readiness | **GREEN** | growth-readiness | Keep (rollout only — PAS le Marketing Readiness Score) |
| Campaign Management | **ORANGE** | growth-engine/campaigns | Étendre (state machine complète, creatives, budget, schedule, approval, external refs) |
| Campaign Budgeting (TND) | **RED** | — | Nouveau (dans domaine campaigns) |
| Campaign Dry Run | **RED** | — | Nouveau (propriété transverse) |
| External Ad Platforms (Meta/Google/TikTok/LinkedIn) | **RED** | — | Nouveau (ports/adapters) |
| Cookie Consent Wiring (front↔ConsentService) | **ORANGE** | consent + CookieBanner.jsx | Étendre (câbler) |
| **UTM capture serveur** | **RED** | (utm.js client only) | Nouveau |
| **Referrer / traffic source** | **RED** | — | Nouveau |
| **Attribution model** | **RED** | — | Nouveau |
| **Identity stitching (visitor↔user)** | **RED** | — | Nouveau |
| Favorites / Watchlist (serveur) | **RED** | (localStorage client) | Nouveau (domaine lots) + signal vers interests |
| AI Provider abstraction | **RED** | — | Nouveau |
| Prompt Registry | **RED** | — | Nouveau |
| Structured AI Output (validation) | **RED** | — | Nouveau |
| Content Generation (multicanal) | **RED** | — | Nouveau |
| Audience Intelligence (IA) | **ORANGE** | growth-interests | Étendre + AIProvider |
| Video Script Generation | **RED** | — | Nouveau (via AIProvider) |
| Creative Variants (A/B) | **RED** | — | Nouveau + growth-experiments |
| Marketing Readiness Score | **RED** | — | Nouveau (déterministe + advisory IA) |
| Marketing Metrics (ROAS/CAC/CPR/CPB) | **RED** (dépend attribution) | (KPI catalog placeholders) | Nouveau après attribution |
| Revenue / Commission Attribution | **RED** | (financial_settlements existe) | Nouveau (jointure attribution) |
| Decision Center (UI) | **ORANGE** | admin/growth/* | Étendre |
| Rule Engine (auction growth) | **ORANGE** | growth-alerts | Étendre |
| Statistical Recommendations | **ORANGE** | growth-recommendations | Étendre |
| LLM Explanation | **RED** | — | Nouveau (via AIProvider) |
| Confidence system | **RED** | — | Nouveau (dérivé données, pas LLM) |
| Observability (AI cost/tokens) | **ORANGE** | growth-foundations/observability | Étendre |
| Data Anonymization DEV/PREPROD | **RED** | — | Nouveau (tooling) |
| Predictive/ML optimization | **BLUE** | — | Différé (Phase 4) |
| Multi-touch attribution | **BLUE** | — | Différé (après first/last touch) |
| FX conversion réelle | **BLUE** | — | Différé |

---

## Détail des gaps ORANGE / RED

### GAP-1 — Tracking & UTM capture serveur — **RED** — Priorité **P0** — Phase 0.5
- **Current** : `utm.js` stocke les UTM en `localStorage` (first-touch 30j) mais ne les POST jamais ; `/analytics/pageview` ne reçoit que `{page, visitorId}`.
- **Gap** : aucun champ utm/referrer/landing/session côté serveur.
- **Recommended extension** : étendre le contrat `/analytics/pageview` (additif, champs optionnels) + nouvelle capacité de capture des touchpoints. Nouveau composant : **oui** (attribution est une responsabilité neuve). Rattachement : sous-domaine `attribution` **dans growth-engine** (cohérent avec tracking).
- **Data impact** : nouvelles tables `growth_attribution_touch`, `growth_visitor_session` (voir 02). **Aucune** modif destructive.
- **API impact** : additif (champs optionnels sur pageview + endpoints internes lecture).
- **Frontend impact** : `Layout.jsx`/`AnalyticsTracker` envoient les UTM déjà captés + referrer (sous consentement).
- **Security/RGPD** : pas d'IP brute, gate consentement `analytics` (fonctionnel minimal) ; `ads` requis pour attribution publicitaire.
- **Observability** : `attribution completeness`, `unknown attribution ratio`.
- **Dependencies** : Consent wiring (GAP-6).

### GAP-2 — Attribution model + Identity stitching — **RED** — P0 — Phase 0.5
- **Current** : visiteur anonyme (`mzd_vid`) jamais relié à `user_id` ; chaîne conversion non tracée.
- **Gap** : impossible de calculer ROAS/CAC/CPR/CPB.
- **Recommended** : modèle **first/last touch** + classification canal (DIRECT/ORGANIC/PAID/EMAIL/SOCIAL/REFERRAL/UNKNOWN) + `AttributionConfidence` (UNKNOWN si données insuffisantes). Identity stitching `visitor_id↔user_id` au login/registration sous consentement (voir 02 §Identity).
- **New component** : oui (`attribution` sub-domain). **Extensible** vers multi-touch (BLUE).
- **Data** : `growth_identity_link`, `growth_conversion_event` (ou événements typés dans `growth_tracking_events`).
- **RGPD** : base légale + consentement ; pas de fingerprinting ; rétention limitée ; suppression sur retrait consentement.
- **Dependencies** : GAP-1, GAP-6.

### GAP-3 — AI Provider + Prompt Registry + Structured Output — **RED** — P0 (Phase 1) mais **après** 0.5
- **Current** : aucun LLM. Seul IA-ish = OCR Tesseract (`integrations.controller.ts`).
- **Gap** : pas d'abstraction, pas de prompts versionnés, pas de validation de sortie.
- **Recommended** : **nouveau module `ai-provider`** (interface + adapters + orchestration + prompt registry + schema validator). Aucun domaine n'appelle un SDK directement.
- **New component** : oui, justifié (responsabilité transverse neuve).
- **Data** : `marketing_prompts` (registry, code+DB), `growth_ai_usage` (observabilité coût/tokens).
- **Security/RGPD** : jamais de PII envoyée sans minimisation ; timeout/retry/rate-limit ; provider remplaçable ; flag `growth.ai.enabled` (OFF prod initial).
- **Dependencies** : indépendant de la data pour la génération de contenu « brouillon », mais l'exploitation décisionnelle dépend de l'attribution.

### GAP-4 — Content Generation / Lot Analysis / Audience / Video / A-B / Marketing Readiness — **RED/ORANGE** — Phase 1
- **Current** : SEO/reco heuristiques ; aucune génération.
- **Recommended** :
  - Lot Analysis, Content multicanal (FB/IG/TikTok/LinkedIn/SEO/Email), Video scripts, A/B variants → **nouveau module `marketing-content`** (utilise `ai-provider` + données lot/growth). i18n (fr/ar/en) natif.
  - Audience Intelligence → **étendre `growth-interests`** (+ couche advisory IA).
  - A/B variants → stockage + comparaison via **`growth-experiments`**.
  - **Marketing Readiness Score** → **nouveau** service **déterministe** (qualité titre/description/images/attributs/prix/timing/localisation/trust vendeur/historique) + couche advisory IA optionnelle. **NE PAS** mettre dans `growth-readiness` (périmètre = rollout engine, confirmé par extraction).
- **Data** : `marketing_ai_generation`, `marketing_readiness_score`.
- **Dependencies** : GAP-3.

### GAP-5 — Campaign Manager complet — **ORANGE** — Phase 2
- **Current** : `growth_campaigns/_steps/_events/_audit` + service CRUD ; statuts `DRAFT/SHADOW/PAUSED/ACTIVE/ARCHIVED` ; ACTIVE bloqué sans `externalCalls`.
- **Gap** : pas de creatives/budget/schedule/approval/external-refs/metrics ; state machine incomplète ; pas de DRY-RUN ; pas d'adapters plateformes.
- **Recommended** : **étendre le domaine campaigns** — nouvelles tables satellites + colonnes additives sur `growth_campaigns` ; state machine complète (DRAFT→GENERATED→PENDING_REVIEW→APPROVED→SCHEDULED→ACTIVE→PAUSED→COMPLETED/CANCELLED/FAILED) ; réutiliser approval (MFA), outbox, flags, audit. Audiences = `growth_segments/_user_segments`.
- **New (justifiés, satellites du domaine campaigns)** : creatives, budget guard (TND), schedule, approval, external refs, metrics ingestion.
- **External adapters** : **nouveau module `ad-connectors`** (port `AdPlatformPort` + Meta/Google/TikTok/LinkedIn) — jamais dans CampaignService.
- **RGPD/Security** : `externalCalls` OFF, DRY-RUN par défaut, budget hard-limit, approbation MFA, idempotence (anti-double publication).
- **Dependencies** : GAP-3 (contenu), GAP-1/2 (métriques réelles).

### GAP-6 — Consent wiring (front↔backend) — **ORANGE** — P0 — Phase 0.5
- **Current** : `CookieBanner.jsx` stocke `cookie_consent` en localStorage, **non relié** à `ConsentService` ni au chargement GA4/Meta (`mzd_analytics_consent` séparé).
- **Recommended** : câbler CookieBanner → catégories (functional / analytics / marketing) → décision tracking → GA4/Meta/first-party ; persister côté backend via `ConsentService` pour les utilisateurs authentifiés. Aucun tracking non-essentiel avant consentement.
- **Dependencies** : préalable à GAP-1/2 (activation tracking).

### GAP-7 — Favorites / Watchlist serveur — **RED** — P1 — Phase 0.5
- **Current** : cœur LotDetail = `localStorage` ; `/favoris-encheres` partiellement serveur.
- **Recommended** : capacité serveur **dans le domaine métier lots** (nouvelle table `lot_favorites` : user_id, lot_id, source, created_at, deleted_at soft) + endpoints follow/unfollow. **Émettre** des events growth `lot.favorited`/`lot.unfavorited` (+ `lot.viewed`) et **étendre `growth-interests`** pour les ingérer (aujourd'hui il ignore vues/favoris). → **EXTEND** interests, **NEW** table favoris (métier, pas growth).
- **Frontend** : brancher le cœur sur l'API sans casser le fallback localStorage.

### GAP-8 — Rule Engine + Decision Engine + Confidence + LLM explanation — **ORANGE/RED** — Phase 3
- **Current** : `growth-alerts` a un rule engine (16 types) ; `growth-recommendations` a un scorer heuristique + interface + explanations structurées.
- **Recommended** : **étendre** ces deux modules pour produire des détections auction-growth (HIGH_TRAFFIC_LOW_BIDDERS, LOW_TRAFFIC_HIGH_CONVERSION, HIGH_INTEREST_LOW_REGISTRATION, CAMPAIGN_UNDERPERFORMING, LOT_HIGH_POTENTIAL, BUDGET_WASTE, AUCTION_ENDING_SOON, INSUFFICIENT_DATA) → evidence → **confidence dérivée des données** (volume/fraîcheur/qualité attribution/taille échantillon/cohérence) → explication LLM optionnelle → décision humaine → suivi outcome.
- **New (justifié)** : un `confidence` service transverse + un modèle `recommendation` enrichi (evidence/estimatedImpact/status NEW→REVIEWED→ACCEPTED→REJECTED→APPLIED→EXPIRED).
- **Dependencies** : GAP-1/2 (sinon confidence toujours faible/UNKNOWN).

### GAP-9 — Observability IA — **ORANGE** — transverse
- **Recommended** : étendre `growth-foundations/observability` : AI calls/success/latency/tokens/coût estimé/schema failures ; campaign dry-runs/publish/failures ; budget guard blocks ; attribution completeness ; unknown attribution ratio ; recommendations count/accepted/rejected/applied/outcome. Ne jamais logger PII/secrets/JWT.

### GAP-10 — Anonymisation DEV/PREPROD — **RED** — P1 — Phase 0.5
- **Current** : aucun outil (`anonymi*` = 0 hit).
- **Recommended** : **nouveau tooling** (scripts) : anonymiser email/téléphone/noms/adresses, retirer tokens/secrets, **sinks sûrs** (email mock, SMS mock, ad-adapters no-op), suppression de toute livraison externe. Prérequis pour tester le Marketing AI sur données réalistes sans risque.

---

## Priority Matrix

| Priorité | Gaps | Justification |
|---|---|---|
| **P0 (bloquant)** | GAP-1 (UTM), GAP-2 (attribution/identity), GAP-6 (consent wiring), GAP-3 (AIProvider — préalable Phase 1) | Sans data foundation + consentement, aucune métrique fiable ni activation légale |
| **P1 (fort)** | GAP-7 (favoris), GAP-10 (anonymisation), GAP-4 (content), GAP-9 (observabilité) | Enrichit signaux + permet tests sûrs + génère la valeur assistant |
| **P2** | GAP-5 (campaign manager + adapters) | Nécessite contenu + métriques |
| **P3** | GAP-8 (decision engine) | Nécessite attribution mature |
| **BLUE (différé)** | multi-touch, ML prédictif, FX réelle | Après accumulation de données réelles |

---

## Recommended Phasing (confirmé par le code réel)

```
PHASE 0.5 — DATA FOUNDATION   (P0)  → tracking/UTM, attribution, identity stitching, consent wiring, favoris serveur, anonymisation DEV/PREPROD
PHASE 1   — AI ASSISTANT      (P1)  → AIProvider + prompt registry + structured output, lot analysis, content multicanal, video scripts, A/B, marketing readiness score
PHASE 2   — CAMPAIGN MANAGER  (P2)  → extension campaigns (state machine, creatives, budget TND, schedule, approval, external refs), adapters (DRY-RUN), metrics ingestion
PHASE 3   — DECISION ENGINE   (P3)  → rule engine auction-growth, recommendations enrichies, confidence, evidence, LLM explanation, Decision Center
PHASE 4   — OPTIMIZATION      (BLUE)→ optimisation statistique, suggestions d'expériences, budgets recommandés, modèles prédictifs (données réelles requises)
```

**Correction vs proposition initiale** : l'ordre proposé est **confirmé**. La prochaine phase n'est **pas** AI Content Generation directement : elle doit d'abord poser la fondation data (0.5), sinon l'assistant produit du contenu que rien ne peut mesurer et le decision engine n'aurait que de la confidence UNKNOWN.

---

## Dependencies (graphe)

```mermaid
flowchart TD
  DF["PHASE 0.5 — DATA FOUNDATION<br/>tracking · UTM · attribution · identity · consent · favoris · anonymisation"]
  AI["PHASE 1 — AI ASSISTANT<br/>AIProvider · prompts · content · readiness score"]
  CM["PHASE 2 — CAMPAIGN MANAGER<br/>campaigns++ · budget · dry-run · adapters"]
  AM["ATTRIBUTION METRICS<br/>ROAS · CAC · CPR · CPB (réels)"]
  DE["PHASE 3 — DECISION ENGINE<br/>rules · evidence · confidence · LLM explain"]
  OPT["PHASE 4 — OPTIMIZATION"]
  DF --> AI
  DF --> AM
  AI --> CM
  CM --> AM
  AM --> DE
  AI --> DE
  DE --> OPT
  DF -. "parallélisable" .-> ANON["DEV/PREPROD anonymisation"]
  AI -. "parallélisable" .-> READ["Marketing Readiness Score (déterministe)"]
```

**Parallélisable** : dans la Phase 0.5, l'anonymisation DEV/PREPROD et les favoris serveur peuvent avancer en parallèle du tracking/attribution. En Phase 1, le **Marketing Readiness Score déterministe** ne dépend pas de l'IA et peut démarrer avant l'AIProvider.

---

## Risks

| Risque | Impact | Mitigation |
|---|---|---|
| Métriques fabriquées (ROAS/CAC) avant attribution | Décisions faussées | Afficher **N/A** (jamais 0) tant que l'attribution n'est pas mature ; `AttributionConfidence` obligatoire |
| Publication externe = dépense réelle | Perte financière | `externalCalls` OFF, DRY-RUN défaut, budget hard-limit, approbation MFA, idempotence |
| Duplication d'un moteur marketing parallèle | Dette, chevauchement | EXTEND BEFORE CREATE ; table de réutilisation (02) ; ADR |
| PII vers provider IA | RGPD | Minimisation/hachage, jamais de PII brute, consentement |
| Redis non provisionné en prod | Pipeline async indisponible | Démarrer en synchrone + outbox + cron ; Redis/BullMQ activables plus tard |
| Qualité données hétérogène (descriptions/localisation) | Contenu/score dégradés | Score déterministe tolérant au manque + advisory IA |
| Consentement non câblé | Non-conformité | GAP-6 préalable à toute activation tracking |
| Hallucinations LLM en logique métier | Corruption données | Structured output + schema validator obligatoire, jamais de texte brut → métier |

---

## Technical Debt (constaté, hors périmètre direct)
- Fichiers `*.bak.*` / `*_old.ts` (dont `auth.service.ts.bak.*`) — hygiène.
- Tests unitaires frontend (16) **non câblés** à un script npm.
- `payment.defaulted`/`buyer.suspended` émis en strings hors enum `GrowthEventType`.
- Bannière cookies décorrélée du consentement analytics (GAP-6).

---

## GO / NO-GO — Phase 0.5

**GO PHASE 0.5 — DATA FOUNDATION.**

Justification factuelle : (1) l'attribution est **totalement absente** et bloque toute métrique marketing fiable ; (2) le consentement n'est **pas câblé**, ce qui interdit légalement l'activation du tracking ; (3) toutes les briques Growth nécessaires **existent déjà** et sont extensibles → coût d'extension faible, aucun besoin de nouveau moteur ; (4) démarrer par l'IA sans data produirait des sorties non mesurables et une confidence systématiquement UNKNOWN. Les préconditions techniques (flags, consent, outbox, audit, RBAC/MFA) sont **déjà en place**.
