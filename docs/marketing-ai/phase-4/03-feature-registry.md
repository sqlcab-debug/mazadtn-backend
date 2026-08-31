# Phase 4 — 03 · Feature Registry

Code : `feature-registry.ts` (+ `feature-registry.spec.ts`).

## Registre VERSIONNÉ (§31)
Chaque feature déclare : `name, version, source, type, availabilityPct, missingPct, freshness, historicalDepthDays, piiRisk, leakageRisk, usable, reason`.

## FeatureSets (§32)
- `PROMOTION_PRIORITY_FEATURES_V1` (12 features)
- `BIDDER_PROBABILITY_FEATURES_V1` (10 features)

## Features autorisées (§33)
marketingReadiness · auctionPhaseCode · hoursRemaining · lotViews (AS-OF) · favorites · registrationsSoFar · biddersSoFar · bidsSoFar · viewToRegistration · campaignExists · trackingQuality · categoryPriorBidderRate (benchmark catégorie calculé UNIQUEMENT sur ventes closes avant T).

## Features INTERDITES (déclarées pour rejet explicite) (§34/§6)
- **Fuite (FUTURE)** : `finalBid`, `paymentStatus`, `settlementAmount`, `finalCommission`, `winnerUserId`.
- **PII** : `sellerEmail`, `visitorIdRaw`, `winnerUserId`.

## Validation (§86)
`validateFeatureSet()` rejette : feature **inconnue** (`unknown`), **PII** (`forbidden/PII`), **FUTURE** (`forbidden/FUTURE_LEAKAGE`), **non usable**. `isUsableFeature()` = `usable && !piiRisk && leakageRisk!=='FUTURE'`. Le dataset builder n'accepte QUE des FeatureSets valides.

Tests : unknown → reject, `finalBid` → reject, `sellerEmail` → reject (PII), les 2 FeatureSets → valid.
