# Phase 0.5 — 04 — Identity Stitching

## Objectif
Relier `visitor_id` (mzd_vid anonyme) ↔ `user_id` après login/inscription, de façon privacy-preserving.

## Table
`growth_identity_link (visitor_id, user_id, linked_at, link_source, consent_basis, revoked_at)`.

## Endpoint
`POST /api/analytics/identity` (Bearer requis) — body `{ visitorId, linkSource? }`. Le front (Layout `useIdentityStitching`) l'appelle après login **si consentement analytics**, une fois par session (`sessionStorage.mzd_identity_linked`).

## Lifecycle
1. Visiteur anonyme navigue (mzd_vid).
2. À l'authentification, le front connaît `mzd_vid` + le JWT → POST /analytics/identity.
3. `AttributionService.linkIdentity()` (gated `growth.identityStitching.enabled`, fail-open) : `INSERT ... ON CONFLICT DO NOTHING`, `consent_basis='functional'` par défaut, émet `identity.linked`.
4. `link_source` : REGISTER / LOGIN / VERIFY.

## RGPD
- **Aucun fingerprinting** : le lien provient d'une connaissance directe (le visiteur devient identifié).
- **Aucune IP brute.** IP/UA hashés ailleurs (consent).
- Distinction stricte : lien **functional** (technique) ≠ usage **analytics/ads/profiling**.

## Retrait de consentement
`AttributionService.revokeIdentity(userId)` → `revoked_at=NOW()` sur les liens de l'utilisateur.
- **Révoqué** : usage du lien pour attribution/marketing.
- **Anonymisé/coupé** : le rattachement visiteur↔user n'est plus exploité.
- **Conservé** : toutes les données transactionnelles métier (paiements, enchères, règlements) — obligations légales/comptables. Le stitching ne les touche jamais.
