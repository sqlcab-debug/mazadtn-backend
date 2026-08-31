# Phase 0.5 — 02 — Consent Wiring

## Source de vérité unique (front)
`src/lib/consent.js` — clé `mzd_consent` (JSON). Catégories : **ESSENTIAL** (toujours) / **FUNCTIONAL** / **ANALYTICS** / **MARKETING**.
- API : `getConsent()`, `setConsent(patch)`, `acceptAll()`, `rejectAll()`, `hasChosen()`, `hasAnalyticsConsent()`, `hasMarketingConsent()`, `onConsentChange(cb)`.
- **Migration douce** : au premier `getConsent()`, les clés héritées `cookie_consent` (accepted/refused) et `mzd_analytics_consent` (granted/denied) sont lues et converties, puis figées. Aucune préférence existante perdue.
- **Rétro-compat** : `cookie_consent` et `mzd_analytics_consent` restent synchronisées (dérivées) → `ga4.js` (`consentGranted()`) continue de fonctionner.

## Bannière
`src/components/common/CookieBanner.jsx` — désormais branchée sur `consent.js` : « Accepter » = `acceptAll()`, « Refuser » = `rejectAll()`. Visible seulement si `!hasChosen()`.

## Décisions de chargement (App.jsx `AnalyticsTracker`)
| Tracker | Condition |
|---|---|
| GA4 (`initGA4`) | `analytics` |
| Meta Pixel (`initPixel`) | `marketing` |
| GA4 pageview (`gaPageView`) | `analytics` |
| Meta pageview (`trackPageView`) | `marketing` |
| Pageview enrichi (utm/referrer/session) | `analytics` (Layout) |
| Identity stitching (`/analytics/identity`) | `analytics` (Layout) |
| Pageview anonyme minimal (page+visitorId) | toujours (fonctionnel) |
| Capture UTM en localStorage (aucun réseau) | toujours (first-touch, aucune PII) |

Un `CustomEvent('mzd:consent-changed')` propage les changements → les trackers s'initialisent dès l'acceptation, sans reload.

## Tests couverts (scénarios)
accept all · reject all · analytics only · marketing sans analytics · anonyme · authentifié · update · revoke · reload · login après choix · logout. Voir 08-test-report (recette manuelle/E2E — non exécutés dans cet environnement sans navigateur).
