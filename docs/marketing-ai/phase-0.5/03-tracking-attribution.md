# Phase 0.5 — 03 — Tracking & Attribution

## Contrat API (additif, rétro-compatible)
`POST /api/analytics/pageview` (public) — DTO `PageviewDto` (`src/modules/analytics/dto/pageview.dto.ts`).
- Ancien contrat `{ page, visitorId }` **toujours valide**.
- Nouveaux champs **optionnels** : `sessionId`, `landingUrl`, `referrer`, `utm{source,medium,campaign,content,term}`, `gclid`, `fbclid`.
- Validation `class-validator` : longueurs bornées (utm ≤200, url/referrer ≤2048, ids ≤255), jamais interprété comme HTML.

## Session & visitor
- `visitor_id` = `mzd_vid` existant (aucun 2ᵉ identifiant).
- `session_id` = `src/lib/session.js` (nouvelle session après 30 min d'inactivité).
- Le front envoie l'enrichissement **uniquement sous consentement analytics** (Layout `usePageTracking`).

## Service (`AttributionService`, `src/modules/growth-engine/attribution/`)
- `captureTouchpoint()` : upsert session (`page_views++`), insert first-touch (idempotent), remplace last-touch, classe le canal. Gated `growth.attribution.enabled`. **Fail-open.**
- `getAttribution(visitorId)` : `{ firstTouch, lastTouch, channel, confidence, isAttributable }`.
- `recordConversion(stage, ctx)` : écrit dans `growth_tracking_events` (ADR-003).

## Classification canal (déterministe, `channel-classifier.ts`)
Priorité : gclid/fbclid ou medium payant → **PAID** ; medium email/source newsletter → **EMAIL** ; source/medium/referrer social → **SOCIAL** ; medium organic ou referrer moteur → **ORGANIC** ; UTM non classé → **REFERRAL** ; referrer externe sans UTM → **REFERRAL** ; ni UTM ni referrer → **DIRECT** ; sinon **UNKNOWN**. Fonction pure, **13 tests unitaires** (PASS).

## Confidence (déterministe, `attribution-confidence.ts`)
Grade HIGH/MEDIUM/LOW/**UNKNOWN**. `UNKNOWN` = état valide (aucun identifiant ni signal). Facteurs pondérés : visitor_id, session_id, UTM, referrer, identity_link, fraîcheur, cohérence. **6 tests unitaires** (PASS). Jamais un nombre LLM.

## Conversions
Listener découplé `AttributionConversionListener` (`@OnEvent('growth.domain-event')`) mappe : `lot.viewed`→lot_view, `user.registered`→registration, `bid.placed`→bid, `payment.created`→win, `payment.completed`→payment. **Aucune modification de bids/payments/auth.** Fail-open + gated.

## Signal `lot.viewed`
Émis par `LotsService.findByIdOrSlug` **uniquement** pour une vue DISTINCTE d'un utilisateur connecté (dédup via `lot_views`, viewer_key `u:<uid>`). Fire-and-forget.
