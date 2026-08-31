# ADR-002 — Identity Stitching anonyme → authentifié

**Statut** : Accepté (Phase 0.5). **Date** : 2026-08-30.

## Contexte
Le visiteur anonyme (`mzd_vid`) n'était jamais relié au compte, empêchant toute attribution de conversion.

## Décision
Lien **explicite et privacy-preserving** dans `growth_identity_link (visitor_id, user_id, link_source, consent_basis, revoked_at)`.
- Le lien provient d'une **connaissance directe** : le visiteur s'authentifie (endpoint `POST /analytics/identity`, Bearer requis) → le front envoie son `mzd_vid`. **Aucun fingerprinting.**
- Gated `growth.identityStitching.enabled` (OFF défaut) + consentement analytics côté front avant l'appel. `consent_basis` trace la base (functional/analytics/ads).
- Idempotent (`ON CONFLICT (visitor_id,user_id) DO NOTHING`). Révocation via `revoked_at` (retrait de consentement) — **les données transactionnelles ne sont jamais supprimées**.

## Alternatives écartées
- Fingerprinting navigateur : refusé (RGPD, invasif).
- Lien implicite par IP : refusé (pas d'IP brute stockée).

## Conséquences
- Le lien technique (functional) est distinct de l'usage marketing (ads/profiling) : on ne mélange pas identity linking et activation publicitaire.
