# Phase 0.5 — 07 — Security & RGPD Review

## Privacy
- **Aucune IP brute stockée** (attribution/sessions : géo dérivée uniquement ; `user_agent_hash` = sha256 tronqué, non réversible en fingerprint).
- **Aucun fingerprinting** : identity stitching = connaissance directe (login), jamais d'empreinte.
- Consentement respecté : enrichissement UTM/GA4/Meta/identity **gated côté front** (analytics/marketing) + **gated côté back** (`growth.attribution/identityStitching.enabled`).
- **Aucune PII envoyée à un provider IA** (aucun provider IA en Phase 0.5).
- Retrait de consentement : `revokeIdentity` ; données transactionnelles conservées (obligation légale).

## Entrées non fiables
- DTO `class-validator` sur pageview/identity/favorites : longueurs bornées, types stricts, `forbidNonWhitelisted` global. UTM/URL/referrer jamais interprétés comme HTML (stockés en paramètres SQL bornés).
- Merge favoris : filtre UUID plausible (`^[0-9a-fA-F-]{16,64}$`), cap 500 items.
- Requêtes SQL paramétrées ($1,$2…) → pas d'injection.

## RBAC / accès
- `/analytics/pageview` : public (comme avant). `/analytics/identity` + `/favorites/*` : `JwtAuthGuard` (Bearer requis). Aucun endpoint admin ajouté.
- Deny-by-default global inchangé.

## Fail-open / non-régression
- Toute l'attribution/favoris/lot.viewed est **fire-and-forget + try/catch** : une panne analytique ne bloque JAMAIS enchère/paiement/login.
- Aucune logique enchère/paiement/auth modifiée. `LotsService.findByIdOrSlug` : seul ajout = émission event sur vue distincte (déjà non bloquant).

## Secrets / logs
- Aucun secret hardcodé introduit. Aucun log de visitor_id/user_id en clair dans des métriques agrégées prévues (Workstream L — à instrumenter en agrégat).
- Script d'anonymisation neutralise les secrets et refuse la PROD (fail-closed, testé).

## External safety
- `growth.externalCalls.enabled=false` (inchangé). Aucun appel Meta/Google/TikTok/LinkedIn ajouté. Dépense = 0 TND. Conversions écrites en `SHADOW`.
