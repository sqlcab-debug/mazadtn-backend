# Phase 0.5 — 01 — Modèle de données

DDL : `src/database/migrations/marketing-attribution.ddl.ts` (enregistré dans `migrations.service.ts`, exécuté au boot). **Additif, idempotent (`IF NOT EXISTS`), sans FK dure, aucune IP brute.** Schéma `mazadtn`.

## Tables créées

### `growth_visitor_session`
Session first-party (une ligne par `(visitor_id, session_id)`).
`id`(uuid pk) · `visitor_id`(varchar64) · `session_id`(varchar64) · `first_seen_at` · `last_seen_at` · `landing_url` · `referrer` · `country_code`/`country`/`city`(géo dérivée) · `user_agent_hash`(sha256 tronqué, non réversible en fingerprint) · `page_views`(int) · `created_at`/`updated_at`.
Index : `uq_growth_visitor_session (visitor_id, session_id)`, `idx_growth_visitor_session_visitor`.

### `growth_attribution_touch`
Touchpoints first/last.
`id` · `visitor_id` · `session_id` · `touch_type`('first'|'last') · `utm_source/medium/campaign/content/term` · `channel_class` · `campaign_id`(nullable) · `creative_id`(nullable) · `landing_url` · `referrer` · `gclid`(nullable) · `fbclid`(nullable) · `captured_at`.
Index : `uq_growth_attribution_touch_first (visitor_id) WHERE touch_type='first'` (idempotence first-touch), `idx_..._visitor`, `idx_..._campaign`.

### `growth_identity_link`
Lien visiteur↔user.
`id` · `visitor_id` · `user_id` · `linked_at` · `link_source`(REGISTER|LOGIN|VERIFY) · `consent_basis`(functional|analytics|ads) · `revoked_at`(nullable).
Index : `uq_growth_identity_link (visitor_id, user_id)`, `idx_..._user`.

### `lot_favorites`
Favoris serveur (domaine métier), soft delete.
`id` · `user_id` · `lot_id` · `source` · `created_at` · `deleted_at`(nullable).
Index : `uq_lot_favorites_active (user_id, lot_id) WHERE deleted_at IS NULL`, `idx_lot_favorites_user`, `idx_lot_favorites_lot`.

## Conversions
Pas de nouvelle table (ADR-003) : réutilisation de `growth_tracking_events` (`event_type='conversion.<stage>'`, `destination='INTERNAL_ANALYTICS'`, `payload` jsonb, `shadow=true`).

## Sécurité DB
Aucune table/colonne supprimée ; aucune FK dure vers le métier ; toutes les tables **vides et inertes** tant que les flags `growth.attribution/identityStitching/favorites` sont OFF. Idempotence : `CREATE ... IF NOT EXISTS` → 2ᵉ exécution sans effet.
