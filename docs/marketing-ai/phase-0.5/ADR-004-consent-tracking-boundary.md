# ADR-004 — Frontière Consentement ↔ Tracking

**Statut** : Accepté (Phase 0.5). **Date** : 2026-08-30.

## Contexte
Incohérence historique : `cookie_consent` (accepted/refused) et `mzd_analytics_consent` (granted/denied) non synchronisés ; GA4/Meta non reliés à la bannière.

## Décision
**Source de vérité unique** : `src/lib/consent.js` (`mzd_consent` JSON), catégories **ESSENTIAL / FUNCTIONAL / ANALYTICS / MARKETING**.
- Migration douce depuis les clés héritées (aucune préférence perdue) ; les clés héritées restent **synchronisées** (dérivées) pour compat.
- Règles de chargement :
  - **GA4** (`initGA4`) : seulement si `analytics`.
  - **Meta Pixel** (`initPixel`) : seulement si `marketing`.
  - **Pageview first-party enrichi** (utm/referrer/session) : seulement si `analytics`. Le pageview **anonyme minimal** (page + visitorId) reste (fonctionnel).
  - **Identity stitching** (`/analytics/identity`) : seulement si `analytics`.
- Un `CustomEvent('mzd:consent-changed')` propage les changements en temps réel (les trackers réagissent sans reload).

## Conséquences
- Aucun tracking non essentiel avant consentement. Bannière = accept-all / refuse-non-essentiel, extensible à un panneau granulaire plus tard.
