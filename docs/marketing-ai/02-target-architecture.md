# 02 — Target Architecture — MazadTN Growth Platform (Marketing AI)

> Conception uniquement. **Aucun code, aucune migration, aucun provider IA configuré, aucune API publicitaire connectée.** Toutes les propositions de tables sont des *modèles*, pas des migrations. Date : 2026-08-30.

---

## 1. Architecture Principles

1. **EXTEND BEFORE CREATE** — réutiliser les modules `growth-*` ; un module neuf n'existe que si la responsabilité est réellement nouvelle et justifiée.
2. **Une seule plateforme** — « MazadTN Growth Platform » (Growth Engine + capacités IA/marketing additionnelles), pas de moteur marketing parallèle.
3. **Human-in-the-loop** — `AI DRAFT → REVIEW → APPROVED → SCHEDULED → PUBLISHED`, audit à chaque transition.
4. **Safe-by-default** — shadow ON, external publishing OFF, dry-run ON, budget hard-limit ON, kill-switch ON, fail-closed. Réutilise les flags `growth.*` existants.
5. **Provider-agnostic AI** — aucun domaine n'appelle un SDK IA directement ; prompts versionnés ; sorties validées par schéma.
6. **Privacy-first** — consentement par canal (existant), pas d'IP brute, pas de fingerprinting, minimisation PII, jamais de PII vers l'IA.
7. **Attribution-honest** — `N/A` et `AttributionConfidence` plutôt que des chiffres fabriqués.
8. **Additif & réversible** — DDL idempotent additif (`IF NOT EXISTS`), aucun contrat cassé, feature-flag + rollback pour tout.
9. **Redis optionnel** — démarrer synchrone + outbox + cron ; workers activables plus tard.

---

## 2. Current Growth Architecture (rappel factuel)

```mermaid
flowchart LR
  subgraph Business
    B1[bids] --> EB
    B2[payments] --> EB
    B3[auth] --> EB
    B4[sales/cron] --> EB
    B5[user-alerts] --> EB
  end
  EB["emitGrowth() → EventEmitter2<br/>channel growth.domain-event"]
  EB --> W["growth-engine/wiring<br/>(gated isEnabled)"]
  W --> OBX[(outbox)]
  OBX --> Q["BullMQ (OFF)"]
  W --> TRK[(growth_tracking_events<br/>SHADOW)]
  W --> AUD[(growth_governance_audit)]
  subgraph Shadow engines
    INT[growth-interests]
    REC[growth-recommendations]
    ALR[growth-alerts]
    SEG[segmentation]
    CMP[campaigns]
    SEO[growth-seo]
    PLC[growth-placements]
    EXP[growth-experiments]
  end
  W -.-> INT & REC & ALR & SEG & CMP & SEO & PLC & EXP
  CFG["GrowthConfigService<br/>flags growth.* (default OFF, monitorOnly)"] --- W
  CON["ConsentService (email/sms/…/ads)"] --- TRK
```

---

## 3. Target Growth Architecture

Ajouts en **gras** ; le reste est réutilisé.

```mermaid
flowchart TB
  subgraph Business["Domaine métier (émetteurs d'events)"]
    LOTS[lots] ; BIDS[bids] ; PAY[payments] ; AUTHm[auth] ; SALES[sales] ; UAL[user-alerts]
    FAV["**lot_favorites (NEW, métier)**"]
  end
  subgraph Ingest["Data Foundation (Phase 0.5)"]
    PV["analytics /pageview<br/>(EXTEND: utm/referrer/session)"]
    ATT["**attribution sub-domain (NEW dans growth-engine)**<br/>touchpoints · identity stitching · channel/first-last touch"]
  end
  subgraph Platform["MazadTN Growth Platform (existant, étendu)"]
    EB["emitGrowth / event bus"] --> WIRE["growth wiring"]
    WIRE --> OBX[(outbox)] --> QUE["queue (Redis optionnel)"]
    INT["growth-interests (EXTEND: vues+favoris)"]
    SEG["segmentation → audiences"]
    REC["growth-recommendations (EXTEND: rules+evidence+confidence)"]
    ALR["growth-alerts (EXTEND: règles auction-growth)"]
    EXP["growth-experiments (A/B contenu)"]
    SEOe["growth-seo (EXTEND: AIProvider)"]
    CMP["campaigns (EXTEND: state machine, creatives, budget, schedule, approval)"]
    GOV["governance + kill-switch"] ; FLAGS["flags growth.*"] ; CONS["consent (email/…/ads)"]
  end
  subgraph AIlayer["Couche IA (Phase 1, NEW)"]
    AIP["**ai-provider** (interface + adapters + orchestration)"]
    PR["**prompt-registry** (versionné)"]
    SV["**structured-output validator**"]
    MC["**marketing-content** (lot analysis, multicanal, vidéo, A/B)"]
    MRS["**marketing-readiness-score** (déterministe + advisory)"]
  end
  subgraph Ads["Publication externe (Phase 2, NEW)"]
    PORT["**AdPlatformPort**"]
    META["**MetaAdapter**"] ; GOOG["**GoogleAdapter**"] ; TT["**TikTokAdapter**"] ; LI["**LinkedInAdapter**"]
  end
  subgraph Decide["Decision Engine (Phase 3)"]
    RULE["**rule engine auction-growth** (EXTEND alerts)"]
    CONF["**confidence service (NEW)**"]
    DEC["Decision Center (EXTEND admin/growth UI)"]
  end
  FAV --> EB ; PV --> ATT --> EB
  LOTS & BIDS & PAY & AUTHm & SALES & UAL --> EB
  WIRE --> INT & SEG & REC & ALR & CMP & SEOe
  MC --> AIP --> PR ; AIP --> SV
  MC --> CMP
  MRS --> AIP
  CMP --> PORT --> META & GOOG & TT & LI
  ATT --> REC ; INT --> REC ; SEG --> CMP
  REC --> RULE --> CONF --> DEC
  CONS -. gate .- ATT & CMP & PORT
  FLAGS -. gate .- CMP & AIP & PORT & RULE
  GOV -. kill .- CMP & PORT & AIP
```

---

## 4. Domain Boundaries & Module Ownership

| Domaine | Module | Statut | Responsabilité |
|---|---|---|---|
| Ingestion & attribution | `growth-engine/attribution` (**NEW sub-domain**) | NEW | Capture touchpoints UTM/referrer, sessions, identity stitching, first/last touch, channel, confidence |
| Signaux d'intérêt | `growth-interests` | EXTEND | Ingérer `lot.viewed`, `lot.favorited` |
| Audiences | `growth-engine/segmentation` | KEEP | Segments → CampaignAudience |
| Recommandations/décision | `growth-recommendations` + `growth-alerts` | EXTEND | Rules + evidence + confidence + explication LLM |
| Génération de contenu | `marketing-content` (**NEW module**) | NEW | Lot analysis, contenu multicanal, scripts vidéo, variantes A/B |
| Score marketing | `marketing-readiness` (**NEW, petit**) | NEW | Score déterministe + advisory IA (lot/campagne) |
| Abstraction IA | `ai-provider` (**NEW module**) | NEW | Interface, adapters, orchestration, prompt registry, validation schéma, observabilité IA |
| Campagnes | `growth-engine/campaigns` | EXTEND | State machine, creatives, budget, schedule, approval, external refs, metrics |
| Connecteurs pub | `ad-connectors` (**NEW module**) | NEW | Ports/adapters Meta/Google/TikTok/LinkedIn, DRY-RUN |
| Consentement | `growth-engine/consent` | KEEP | Gate ads/analytics/marketing |
| Gouvernance | `growth-engine/governance` + flags | KEEP | Kill-switch, flags, audit |
| Observabilité | `growth-foundations/observability` | EXTEND | Métriques IA/campagnes/attribution |
| Favoris | domaine `lots` (`lot_favorites`) (**NEW table**) | NEW | Follow/unfollow serveur + émission d'events |
| Anonymisation | `scripts/` DEV/PREPROD (**NEW tooling**) | NEW | Sinks sûrs, masquage PII |

---

## 5. Data Model Proposal (modèles — PAS de migration)

> Tous additifs, schéma `mazadtn`, `IF NOT EXISTS`, aucune colonne/table supprimée. Préfixe `growth_` pour rester cohérent avec l'existant.

### 5.1 Attribution & tracking (Phase 0.5)
- **`growth_visitor_session`** : `id` PK, `visitor_id` (mzd_vid), `session_id`, `first_seen_at`, `last_seen_at`, `landing_url`, `referrer`, `user_agent_hash`, `country`, `city` (dérivés, jamais d'IP brute).
- **`growth_attribution_touch`** : `id` PK, `visitor_id`, `session_id`, `touch_type` (`first`|`last`), `utm_source/medium/campaign/content/term`, `channel_class` (DIRECT/ORGANIC/PAID/EMAIL/SOCIAL/REFERRAL/UNKNOWN), `campaign_id` (FK optionnel `growth_campaigns`), `creative_id`, `landing_url`, `referrer`, `gclid?`, `fbclid?`, `captured_at`.
- **`growth_identity_link`** : `id` PK, `visitor_id`, `user_id`, `linked_at`, `link_source` (register/login/verify), `consent_basis` (analytics/ads/functional), `revoked_at?`.
- **`growth_conversion_event`** (ou événements typés dans `growth_tracking_events` existant) : `id`, `visitor_id`, `user_id?`, `stage` (visit/lot_view/registration/bid/win/payment/commission), `entity_id`, `attribution_touch_id?`, `value_tnd?`, `occurred_at`.

### 5.2 Favoris (Phase 0.5, domaine métier)
- **`lot_favorites`** : `id` PK, `user_id`, `lot_id`, `source` (lot_detail/catalogue/email), `created_at`, `deleted_at` (soft). Unique `(user_id, lot_id)`.

### 5.3 IA & contenu (Phase 1)
- **`marketing_prompts`** : `key`, `version`, `template`, `schema_ref`, `lang`, `status` (ACTIVE/DEPRECATED), `created_at` (registry code+DB).
- **`marketing_ai_generation`** : `id`, `entity_type` (lot/sale/campaign), `entity_id`, `channel` (facebook/instagram/tiktok/linkedin/seo/email/video), `lang` (fr/ar/en), `variant` (A/B/C), `prompt_key`, `prompt_version`, `input_hash`, `output_json`, `status` (DRAFT/REVIEW/APPROVED/REJECTED), `provider`, `tokens_in/out`, `cost_est`, `created_by`, `created_at`.
- **`marketing_readiness_score`** : `id`, `lot_id`, `score` (0-100), `breakdown_json` (contributions explicables), `advisory_json?` (IA), `computed_at`.
- **`growth_ai_usage`** : `id`, `call_id`, `provider`, `prompt_key/version`, `tokens_in/out`, `cost_est`, `latency_ms`, `status`, `schema_valid`, `created_at` (observabilité).

### 5.4 Campagnes (Phase 2 — extension additive)
- **Colonnes additives** sur `growth_campaigns` : `dry_run` BOOL DEFAULT true, `objective`, `currency` DEFAULT 'TND', `schedule_json`, `approval_status`, `external_status`.
- **`growth_campaign_creative`** : `id`, `campaign_id`, `channel`, `lang`, `variant`, `generation_id?` (→ `marketing_ai_generation`), `headline`, `primary_text`, `description`, `cta`, `hashtags`, `media_ref`, `utm_json`, `created_at`.
- **`growth_campaign_audience`** : `id`, `campaign_id`, `segment_key` (→ `growth_segments`), `estimated_size`, `created_at`.
- **`growth_campaign_budget`** : `id`, `campaign_id`, `currency` DEFAULT 'TND', `daily_budget`, `total_budget`, `spent_amount` DEFAULT 0, `hard_limit`, `approval_threshold`, `requires_mfa` BOOL DEFAULT true.
- **`growth_campaign_schedule`** : `id`, `campaign_id`, `phase` (J-7/J-3/J-1/H-3/H-0.5/post), `offset_minutes` (configurable), `channel`, `creative_id`, `run_at`.
- **`growth_campaign_approval`** : `id`, `campaign_id`, `from_status`, `to_status`, `actor_id`, `actor_role`, `mfa_verified`, `note`, `created_at`.
- **`growth_campaign_external_ref`** : `id`, `campaign_id`, `platform` (meta/google/tiktok/linkedin), `external_campaign_id`, `external_adset_id`, `external_creative_id`, `idempotency_key`, `dry_run` BOOL, `created_at`.
- **`growth_campaign_metric`** : `id`, `campaign_id`, `platform`, `metric_date`, `impressions`, `reach`, `clicks`, `spend`, `currency`, `ingested_at` (ingestion réelle plus tard).

### 5.5 Décision (Phase 3)
- **`growth_recommendation` (enrichi)** : `type`, `severity`, `auction_id?`, `lot_id?`, `campaign_id?`, `detected_at`, `evidence_json`, `recommendation`, `confidence` (0-1), `confidence_basis_json`, `estimated_impact_json`, `status` (NEW/REVIEWED/ACCEPTED/REJECTED/APPLIED/EXPIRED), `explanation_llm?`, `explained_at?`.

---

## 6. Event Model

Réutilise `emitGrowth(emitter, type, payload, userId)` (in-process EventEmitter2, `growth.domain-event`) + outbox pour la durabilité. **Nouveaux types d'events** (à ajouter à `GrowthEventType`) :
`visitor.landing`, `lot.viewed`, `lot.favorited`, `lot.unfavorited`, `attribution.touch_captured`, `identity.linked`, `campaign.approved`, `campaign.published`, `campaign.metric_ingested`, `marketing.content_generated`, `recommendation.created`.
Régulariser aussi les strings hors-enum existantes (`payment.defaulted`, `buyer.suspended`).

---

## 7. Tracking Model (Phase 0.5)

- **Client** (`Layout.jsx`/`AnalyticsTracker`) : après consentement, POST additif vers `/analytics/pageview` avec `{ page, visitorId, sessionId, utm{...} (déjà capté par utm.js), referrer, landingUrl }`. Aucun tracking non essentiel avant consentement.
- **Serveur** : `analytics` (EXTEND) route les touchpoints vers `attribution` (NEW sub-domain) qui écrit `growth_visitor_session` + `growth_attribution_touch`. `INTERNAL_ANALYTICS` (destination existante, `requires_consent=false`) sert le first-party ; GA4/META (`requires_consent=true`) restent OFF tant que consentement `ads`/`analytics` absent.

```mermaid
flowchart LR
  AD["Ad impression (plateforme)"] --> CLK[Ad click + utm/gclid/fbclid]
  CLK --> LAND[Landing MazadTN]
  LAND --> VIS["visitor_id (mzd_vid)"]
  VIS --> PV[page_view]
  PV --> LV[lot_view]
  LV --> REG[registration]
  REG --> STITCH{"consent ok ?"}
  STITCH -- oui --> LINK["growth_identity_link<br/>visitor_id ↔ user_id"]
  STITCH -- non --> ANON["reste anonyme"]
  LINK --> BID[bid] --> WIN[win] --> PAYc[payment] --> FS[financial_settlement] --> COM[commission]
  classDef n fill:#e3f2fd,stroke:#1976d2;
  class AD,CLK,LAND,VIS,PV,LV,REG,LINK,BID,WIN,PAYc,FS,COM n;
```

---

## 8. Attribution Model

- **Phase initiale** : first-touch + last-touch. Classification canal : DIRECT / ORGANIC / PAID / EMAIL / SOCIAL / REFERRAL / UNKNOWN (dérivée des utm + referrer).
- **AttributionConfidence** : dérivée de la complétude (utm présents ?), de la fraîcheur, de la présence d'un `identity_link`, de la cohérence session. **UNKNOWN** si données insuffisantes → jamais de ROAS/CAC affiché comme fiable.
- **Extensibilité** : le modèle touch-based permet d'ajouter le multi-touch (linéaire/position-based) plus tard (BLUE) sans refonte.

---

## 9. Identity Stitching — lifecycle (privacy-preserving)

```mermaid
sequenceDiagram
  participant U as Visiteur (mzd_vid)
  participant F as Frontend
  participant A as analytics/attribution
  participant C as ConsentService
  U->>F: arrive (utm/referrer)
  F->>C: état consentement (functional/analytics/ads)
  alt analytics accepté
    F->>A: pageview {visitorId, sessionId, utm, referrer}
    A->>A: growth_visitor_session + growth_attribution_touch (first/last)
  else refusé
    A->>A: rien (ou strictement essentiel)
  end
  U->>F: inscription / login
  F->>A: événement auth {visitorId, userId}
  A->>C: hasConsent(userId,'analytics'/'ads')
  alt consentement + base légale
    A->>A: growth_identity_link(visitor_id↔user_id) + backfill acquisition_source/first_touch
  else sans consentement ads
    A->>A: lien functional-only (pas d'usage publicitaire), pas de PII
  end
```

Contraintes : pas d'IP brute, pas de fingerprinting, hachage IP/UA (déjà le cas côté consent), rétention limitée, suppression sur retrait de consentement, `link_source`/`consent_basis` tracés.

---

## 10. AI Provider Architecture

```mermaid
flowchart TB
  DOM["Domaines (marketing-content, marketing-readiness, growth-seo, decision)"] --> ORCH["AIProvider orchestration"]
  ORCH --> PR["Prompt Registry (versionné)"]
  ORCH --> ADP{Provider adapter}
  ADP --> P1["Adapter A (ex. Anthropic)"]
  ADP --> P2["Adapter B (ex. OpenAI)"]
  ADP --> MOCK["MockAdapter (DEV/PREPROD/tests)"]
  ORCH --> SV["Structured Output Validator (schéma)"]
  SV --> DTO["Domain DTO validé"]
  ORCH --> OBS["Observabilité IA (tokens/coût/latence/échecs)"]
  ORCH --> POL["timeout · retry contrôlé · rate-limit · fallback"]
```

Contrat conceptuel `AIProvider` (adapté aux usages MazadTN, non copié aveuglément) :
- `generateStructured(promptKey, version, input, schema, {lang, timeout}) → {data, usage}` (chemin par défaut du métier).
- `generateText(promptKey, version, input, {lang}) → {text, usage}` (contenu libre : scripts vidéo).
- `healthCheck()` · `estimateUsage(input)` · `supportedCapabilities()`.
Règle absolue : **aucun domaine n'importe un SDK IA** ; tout passe par `ai-provider`. Provider remplaçable via flag/config.

---

## 11. Prompt Registry

Structure : clés versionnées `<<usage>>:v<N>` — ex. `lot-analysis:v1`, `marketing-content-facebook:v1`, `marketing-content-instagram:v1`, `video-script:v1`, `audience-analysis:v1`, `recommendation-explanation:v1`. Chaque entrée : template + `schema_ref` + langue(s) + statut + version. **Versionnés, auditables, testables, rollbackables**, jamais disséminés en longues chaînes dans les services. Stockage code (source de vérité) + miroir DB `marketing_prompts` pour audit/rollback runtime.

---

## 12. Structured Output

```mermaid
flowchart LR
  L[LLM] --> J[JSON brut] --> V{Schema Validator}
  V -- valide --> D[Domain DTO] --> P[(Persistence)]
  V -- invalide --> R["retry contrôlé / fallback / statut REJECTED"]
```
Gérer : malformed output, champs manquants, valeurs hallucinées, langue non supportée, timeout, provider failure. **Interdiction** : texte LLM brut → logique métier directe.

---

## 13. Campaign Architecture & State Machine

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> GENERATED: contenu IA
  GENERATED --> PENDING_REVIEW: soumission
  PENDING_REVIEW --> APPROVED: **RBAC+MFA+audit**
  PENDING_REVIEW --> DRAFT: rejet
  APPROVED --> SCHEDULED: planification
  SCHEDULED --> ACTIVE: **externalCalls ON + budget OK + MFA**
  ACTIVE --> PAUSED
  PAUSED --> ACTIVE
  ACTIVE --> COMPLETED
  DRAFT --> CANCELLED
  SCHEDULED --> CANCELLED
  ACTIVE --> FAILED: erreur adapter
  PAUSED --> CANCELLED
```

Transitions sensibles → **RBAC + MFA + audit** : `PENDING_REVIEW→APPROVED`, `SCHEDULED→ACTIVE`, toute action engageant une dépense. Réutilise `growth_campaign_audit` + `growth-admin` MFA. La machine étend les statuts actuels (`DRAFT/SHADOW/PAUSED/ACTIVE/ARCHIVED`) sans casser l'existant (mapping `SHADOW`→`GENERATED`/`PENDING_REVIEW`, `ARCHIVED`→`COMPLETED/CANCELLED`).

---

## 14. External Adapter Architecture & Publication Flow

```mermaid
flowchart LR
  CS["Campaign domain"] --> PORT["AdPlatformPort (interface)"]
  PORT --> M[MetaAdapter]
  PORT --> G[GoogleAdapter]
  PORT --> T[TikTokAdapter]
  PORT --> L[LinkedInAdapter]
  subgraph DryRun["DRY_RUN (défaut)"]
    M -.-> WOULD["WOULD_CREATE_CAMPAIGN / ADSET / CREATIVE / SCHEDULE / SPEND"]
  end
```

Publication (avec garde-fous) :

```mermaid
flowchart TD
  A[APPROVED] --> B{externalCalls ON ?}
  B -- non --> DRY["DRY_RUN → WOULD_* (aucun appel)"]
  B -- oui --> BG{budget guard OK ?}
  BG -- non --> BLK[BLOCKED budget]
  BG -- oui --> MFA{MFA approuvé ?}
  MFA -- non --> HOLD[hold]
  MFA -- oui --> IDEM{idempotency_key déjà publiée ?}
  IDEM -- oui --> SKIP[skip anti-double]
  IDEM -- non --> PUB[Adapter.publish via outbox] --> REF[(growth_campaign_external_ref)]
```

`AdPlatformPort` isole toute logique fournisseur ; `CampaignService` ne contient aucun appel externe. Idempotence via `idempotency_key` (anti-double publication). Retry uniquement si sûr.

---

## 15. Budget Guard

Champs (`growth_campaign_budget`) : `dailyBudget`, `totalBudget`, `spentAmount`, `currency` (**TND** par défaut), `hardLimit`, `approvalThreshold`, `requiresMfa`. Aucun dépassement silencieux : tout franchissement de seuil → blocage ou approbation MFA. Conversion FX : **prévue** (colonne `currency` + table de taux future) mais **aucune conversion réelle dans ce périmètre** (BLUE).

---

## 16. Dry Run Architecture

DRY-RUN est une **propriété transverse** (`dry_run` par défaut `true` sur campagne + adapters). En dry-run : émission d'événements `WOULD_CREATE_CAMPAIGN/ADSET/CREATIVE/SCHEDULE/SPEND`, écriture dans `growth_campaign_external_ref` avec `dry_run=true`, **aucun appel réseau destructif**. Passage au réel = `externalCalls ON` + budget + MFA.

---

## 17. Recommendation / Decision Engine

```mermaid
flowchart LR
  M["Metrics (attribution, bids, views, favoris, payments)"] --> RULES["Rule Engine (EXTEND growth-alerts)"]
  RULES --> EV["Evidence (métriques utilisées)"]
  EV --> CONF["Confidence service (volume/fraîcheur/attribution/échantillon/cohérence)"]
  CONF --> REC["growth_recommendation (enrichi)"]
  REC --> LLM["Explication LLM optionnelle (ai-provider)"]
  LLM --> HUM["Décision humaine (Decision Center)"]
  HUM --> OUT["Outcome tracking (status + résultat)"]
```

**Rule Engine first** (avant ML) — règles versionnées (config `app_settings` + code), seuils configurables, calibrés progressivement. Types : `HIGH_TRAFFIC_LOW_BIDDERS`, `LOW_TRAFFIC_HIGH_CONVERSION`, `HIGH_INTEREST_LOW_REGISTRATION`, `CAMPAIGN_UNDERPERFORMING`, `LOT_HIGH_POTENTIAL`, `BUDGET_WASTE`, `AUCTION_ENDING_SOON`, `INSUFFICIENT_DATA`. **Confidence** dérivée des données (jamais un nombre LLM arbitraire) ; le LLM ne fait qu'**expliquer**.

---

## 18. Marketing Readiness Score

Déterministe + advisory. Contributions **explicables** : qualité titre, complétude description, images (nombre/qualité), attributs techniques, information prix, timing (délai avant vente), localisation, indicateurs de confiance vendeur, signaux historiques. Chaque contribution renvoie points + raison. Couche IA **optionnelle** (conseils), jamais le chiffre. **Ne vit PAS dans `growth-readiness`** (périmètre = rollout engine, confirmé). Nouveau service léger `marketing-readiness`.

---

## 19. Observability

Étendre `growth-foundations/observability` : `ai.calls/success_rate/latency/tokens/cost_est/schema_failures`, `campaign.dry_runs/publish_requests/failures`, `budget.guard_blocks`, `attribution.completeness/unknown_ratio`, `reco.count/accepted/rejected/applied/outcome`. **Ne jamais logger** password/JWT/secrets/OAuth/PII inutile.

---

## 20. Feature Flags (réutilise `growth.*` existants + ajouts)

Existants réutilisés : `growth.enabled`, `growth.monitorOnly`, `growth.ai.enabled`, `growth.campaigns.enabled`, `growth.tracking.enabled`, `growth.segmentation.enabled`, `growth.externalCalls.enabled` (master appels externes), `growth.consent.enabled`, `growth.recommendations.*`, `growth.alerts.enabled`. Ajouts proposés : `growth.attribution.enabled`, `growth.identityStitching.enabled`, `growth.favorites.enabled`, `growth.marketingContent.enabled`, `growth.readinessScore.enabled`, `growth.adConnectors.enabled`, `growth.dryRun.enforced` (défaut true). Toggle via `POST /api/admin/growth/flags` (ADMIN+MFA+audit) existant.

---

## 21. Security & Consent

- RBAC (`@Roles`) + MFA sur toute approbation/publication/dépense (réutilise le pattern growth-admin).
- Consentement : `ConsentService.hasConsent(userId,'ads'|'analytics'|...)` gate attribution publicitaire, tracking, audiences, retargeting. Cookie wiring (GAP-6) : catégories functional/analytics/marketing → décision de chargement GA4/Meta/first-party.
- Pas de PII vers IA ; SSRF déjà durci ; audit hash-chain ; idempotence publications.

---

## 22. DEV / PREPROD Safety

- Anonymisation : email/téléphone/noms/adresses ; suppression tokens/secrets.
- **Sinks sûrs** : email mock, SMS mock, **ad-adapters no-op** ; suppression de toute livraison externe (`externalCalls` forcé OFF, `growth.dryRun.enforced=true`).
- `MockAdapter` IA en DEV/PREPROD (pas d'appel/coût réel).

---

## 23. Failure Modes

| Mode | Comportement attendu |
|---|---|
| Provider IA down/timeout | retry contrôlé → fallback → statut REJECTED, jamais de blocage métier |
| Sortie IA invalide | schema validator rejette, pas de persistance métier |
| Redis absent | outbox + cron synchrone ; pas d'échec |
| Adapter pub échoue | statut FAILED + audit, pas de double publication (idempotency) |
| Budget dépassé | BLOCKED, notification, aucune dépense |
| Consentement manquant | tracking/ads BLOCKED_CONSENT (statut existant) |
| Attribution incomplète | AttributionConfidence UNKNOWN, métriques = N/A |

---

## 24. Rollout & Rollback Strategy

- **Rollout** : par flag `growth.*`, shadow → internal-only (whitelist testeurs existante) → canary (policy existante) → général. `externalCalls` reste OFF jusqu'à validation prod explicite.
- **Rollback** : chaque capacité = un flag OFF ; migrations additives → pas de rollback destructif ; `rollback-drill` existant réutilisable ; kill-switch global.

---

## 25. Production Safety (valeurs par défaut PROD)

| Réglage | Valeur initiale PROD | Flag |
|---|---|---|
| Growth shadow | ON | `growth.monitorOnly=true` |
| AI content generation | OFF | `growth.ai.enabled` / `growth.marketingContent.enabled=false` |
| External publication | OFF | `growth.externalCalls.enabled=false` |
| Campaign execution | OFF | `growth.campaigns.enabled=false` |
| Dry run | ON | `growth.dryRun.enforced=true` |
| Budget hard-limit | ON | `growth_campaign_budget.hard_limit` |
| MFA approval (publication/dépense) | ON | pattern growth-admin |
| Kill switch | ON | governance |
| Fail closed | ON | (défaut des gates) |

---

## 26. Phase Dependencies (rappel)

```mermaid
flowchart LR
  DF[0.5 Data Foundation] --> AI[1 AI Assistant] --> CM[2 Campaign Manager] --> AM[Attribution Metrics réels] --> DE[3 Decision Engine] --> OPT[4 Optimization]
  DF --> AM
```

---

## 27. TABLE DE RÉUTILISATION (preuve : pas de second moteur)

| Composant Growth existant | Keep | Extend | Replace | Nouvelle responsabilité |
|---|:--:|:--:|:--:|---|
| growth-foundations (events/outbox/queue/flags) | ✅ | | | Support des flux Marketing AI |
| growth-config (flags) | ✅ | ✅ | | + clés attribution/ai/favorites/adConnectors |
| growth-engine/consent | ✅ | | | Gate ads/analytics/marketing (+ cookie wiring) |
| growth-engine/governance (kill-switch) | ✅ | | | Arrêt d'urgence campagnes/IA |
| growth-engine/tracking | | ✅ | | Ajout capture UTM/referrer/attribution |
| growth-engine/segmentation | ✅ | | | → CampaignAudience |
| growth-engine/campaigns | | ✅ | | State machine, creatives, budget, schedule, approval, external refs, metrics |
| growth-interests | | ✅ | | Ingestion vues + favoris ; audience intelligence |
| growth-recommendations | | ✅ | | Rules + evidence + confidence + explication LLM |
| growth-alerts (rule engine) | | ✅ | | Règles auction-growth |
| growth-seo | | ✅ | | Génération via AIProvider |
| growth-experiments | ✅ | | | A/B contenu |
| growth-placements | ✅ | | | Canaux internes |
| growth-readiness | ✅ | | | Rollout/canary (PAS le Marketing Readiness Score) |
| growth-foundations/observability | | ✅ | | Métriques IA/campagnes/attribution |
| analytics/page_views | | ✅ | | + utm/referrer/session, lien attribution |
| admin/growth UI | | ✅ | | Decision Center + écrans Marketing AI |

Aucune ligne **Replace** : rien n'est remplacé, tout est conservé ou étendu.

---

## 28. TABLE DES NOUVEAUX COMPOSANTS (chaque nouveauté justifiée)

| Composant proposé | Pourquoi l'existant ne peut pas le porter | Phase |
|---|---|---|
| `growth-engine/attribution` (sub-domain) | Aucune capture UTM/referrer/session/identity ; responsabilité neuve (le tracking actuel n'a aucun champ attribution) | 0.5 |
| `growth_identity_link` (modèle) | Aucun lien visiteur↔user nulle part | 0.5 |
| `lot_favorites` (table métier) | Favoris uniquement en localStorage ; besoin serveur + event | 0.5 |
| `ai-provider` (module) | Aucun LLM ni abstraction ; interdiction d'appeler un SDK depuis le métier | 1 |
| `prompt-registry` | Aucun prompt versionné aujourd'hui | 1 |
| `marketing-content` (module) | Aucune génération de contenu ; ne relève d'aucun module growth actuel | 1 |
| `marketing-readiness` (service) | `growth-readiness` = rollout engine (confirmé), périmètre différent | 1 |
| `ad-connectors` (ports/adapters) | Aucun connecteur externe ; doit être isolé du CampaignService | 2 |
| `confidence` (service) | Aucun calcul de confiance dérivé des données | 3 |
| Anonymisation DEV/PREPROD (tooling) | Absent (0 hit `anonymi*`) | 0.5 |

Note : les satellites campagne (creatives/budget/schedule/approval/external-refs/metrics) sont des **extensions du domaine campaigns existant**, pas de nouveaux modules.

---

## 29. ADR à créer ultérieurement

- **ADR-001** — Extend Growth Engine vs New Marketing Platform → *Extend*.
- **ADR-002** — First/Last Touch Attribution (extensible multi-touch).
- **ADR-003** — Anonymous-to-Authenticated Identity Stitching (privacy-preserving, consent-gated).
- **ADR-004** — AI Provider Abstraction (provider-agnostic, adapters).
- **ADR-005** — Structured AI Outputs (schema-validated, no raw text → métier).
- **ADR-006** — Human Approval (RBAC+MFA) for Paid Campaigns.
- **ADR-007** — Dry Run First (propriété transverse, défaut ON).
- **ADR-008** — Rule Engine Before ML.
- **ADR-009** — Redis Optional Initially (outbox+cron d'abord).
- **ADR-010** — Marketing Readiness Score déterministe (advisory IA séparé).
- **ADR-011** — Favorites en domaine métier + signal vers growth-interests.

---

## 30. Critères GO pour la phase suivante (Phase 0.5)

Préconditions déjà satisfaites : flags + consent + outbox + audit + RBAC/MFA + shadow existent. La Phase 0.5 devra livrer (toujours additif, feature-flaggé, réversible) : capture UTM serveur, `growth_attribution_touch`/`growth_visitor_session`, identity stitching consent-gated, cookie wiring, `lot_favorites` + events, tooling anonymisation. **Critère de sortie 0.5 → 1** : attribution mesurable (touchpoints capturés + AttributionConfidence calculable) et consentement câblé.
