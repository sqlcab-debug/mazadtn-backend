# Phase 5B — 12 · PROD Activation Runbook (§69)

**NON EXÉCUTÉ. PROD JAMAIS TOUCHÉE.** Procédure séquentielle à suivre plus tard, sur autorisation explicite.

## Séquence
1. **Backup / snapshot DB PROD** (RDS snapshot) — obligatoire.
2. **Deploy code** (backend + admin) contenant le module temporel.
3. **Confirmer flags OFF** : `growth.temporalCollection.{enabled,scheduler,eventDriven,backfill}=false`.
4. **Appliquer DDL** (additive/idempotente ; migrations au boot) — vérifier 0 erreur, objets créés.
5. **Manual capture** contrôlée (1 lot actif) via l'admin → snapshot NOW.
6. **DB assertions** : `captured_at`, versions, métriques, `quality`, **0 PII**, séparation feature/outcome.
7. **Enable collector core** : `enabled=true` (scheduler/eventDriven encore OFF) — valider capture manuelle en prod.
8. **Enable scheduler** : `scheduler=true`. Observer 24–72 h.
9. **Observe** : latence, failure rate, duplicate audit (=0), quality distribution, coverage.
10. **Event-driven** : `eventDriven=true` **seulement après** stabilité (§72). Burst réel → debounce vérifié.
11. **Observe DB growth & quality** sur volume réel ; comparer aux projections ; ajuster cadence/rétention.
12. **Rollback procedure** : `enabled=false` (kill-switch) → arrêt immédiat, snapshots conservés, métier intact.

## Garde-fous permanents
- `backfill` reste OFF (§45). ML reste OFF ; Decision Engine inchangé (§71).
- Aucune publication/ dépense / appel externe (analytique first-party uniquement).
- Mode initial recommandé : **COLLECTION ONLY**.
