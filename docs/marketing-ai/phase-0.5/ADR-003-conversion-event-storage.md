# ADR-003 — Stockage des événements de conversion

**Statut** : Accepté (Phase 0.5). **Date** : 2026-08-30.

## Contexte
Il faut tracer la chaîne VISIT → LOT_VIEW → REGISTRATION → BID → WIN → PAYMENT → COMMISSION. Deux options :
- **A** — réutiliser la table existante `growth_tracking_events`.
- **B** — créer une nouvelle table `growth_conversion_event`.

## Décision
**Option A — réutilisation de `growth_tracking_events`** (moins duplicatif). Les conversions sont écrites avec :
- `event_type = 'conversion.<stage>'` (ex. `conversion.registration`),
- `destination = 'INTERNAL_ANALYTICS'` (destination existante, `requires_consent=false`),
- `payload` JSONB `{ stage, visitorId, entityId, valueTnd }`, `shadow=true`, `status='SHADOW'`.

Un **listener découplé** (`AttributionConversionListener`, `@OnEvent('growth.domain-event')`) traduit les events Growth métier existants (`user.registered`, `bid.placed`, `payment.created`→win, `payment.completed`) + `lot.viewed` en conversions — **sans modifier bids/payments/auth**.

## Conséquences
- Zéro nouvelle table pour les conversions → moins de dette. Gated `growth.attribution.enabled`, fail-open.
- Si un besoin analytique lourd émerge, une vue matérialisée ou une table dédiée pourra être ajoutée sans casser l'existant.
