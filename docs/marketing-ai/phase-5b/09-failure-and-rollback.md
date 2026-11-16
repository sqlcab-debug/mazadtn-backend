# Phase 5B — 09 · Failure & Rollback

## Fail-open métier (§39/§40/§41) — prouvé
- Le collecteur écrit **uniquement** les tables temporelles ; comptes `lots`/`bids`/`sales` **inchangés** avant/après tous les cycles (non-régression au niveau données).
- Échec contrôlé du collecteur (capture d'un lot inexistant → exception) : **les requêtes métier continuent** de fonctionner. La capture par lot est en `try/catch` (un échec lot n'interrompt pas le batch).
- L'analytique temporelle **ne bloque jamais** le métier (bid/login/lot/paiement indépendants — collecteur découplé, additif).

> Les flux applicatifs complets (catalogue/login/bid UI) ne sont pas rejoués dans ce harness ; la non-régression est prouvée au niveau données + isolation. Suites unit métier : voir `10-regression-report.md`.

## Rollback (§62/§63) — prouvé
- `enabled=OFF` + `scheduler=OFF` → `captureActiveBatch` renvoie `skipped:'disabled'`, **0** nouvelle snapshot ; les **361 snapshots existants préservés** (aucune suppression).
- Rollback = **feature flags** uniquement (kill-switch), sans rollback applicatif obligatoire (§70).

## Re-enable (§64) — prouvé
- Réactivation → reprise propre au nouveau bucket. **Aucun backfill artificiel** des buckets manqués pendant l'arrêt (0 snapshot fabriqué sur la fenêtre OFF).

## Kill-switch (§70)
Arrêt immédiat via `growth.temporalCollection.enabled=false`. Effet instantané (no-op), tables conservées.
