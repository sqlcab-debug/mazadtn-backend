# Phase 5 — 04 · Collection Strategy

Code : `temporal-collection.cron.ts`, `temporal-growth-data.service.ts`.

## Modes de capture
1. **Périodique** (§8/§26) — `@Cron('0 */30 * * * *')`, intervalle centralisé (`DEFAULT_CAPTURE_INTERVAL_MS`, 30 min). Ne capture que les ventes **actives/à venir** (pas d'historisation éternelle des ventes terminées).
2. **Event-driven** (§9) — après événement significatif (`lot.viewed`, `lot.favorited`, `bid.placed`, `sale_registration.created`) → marque le lot « dirty ». **Pas** un snapshot par pageview.
3. **Manuelle** (§42) — admin, NOW uniquement.

## Batch & performance (§27/§28)
La capture périodique fait **1 requête batch** de métriques (agrégats par sous-requêtes) pour tous les lots actifs, puis, par lot, 1 lecture du snapshot précédent (qualité) + 1 INSERT. Pas de fan-out N+1 « une dizaine de requêtes par lot » — profil ≈ `2 + N INSERT`. Mesure exposée dans l'audit `temporal_capture_completed.details.queries`.

## Idempotence (§11) & fail-open
INSERT `ON CONFLICT DO NOTHING`. Chaque lot est capturé en `try/catch` (un échec lot n'interrompt pas le batch). Le cron ne lève jamais.

## Gating (§53/§54)
`growth.temporalCollection.enabled` (master) + `.scheduler.enabled` + `.eventDriven.enabled` + `.backfill.enabled` — **tous OFF par défaut**. OFF ⇒ no-op immédiat.
