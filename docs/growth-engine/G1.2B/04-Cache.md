# G1.2B — 04 · Cache

> **Objet** : ne jamais recalculer inutilement. TTL configurable, invalidation, warm-up,
> snapshot.

## 1. Cache persistant

Table `growth_recommendation_cache (user_id, scope, payload JSONB, hits, computed_at,
expires_at)`, PK `(user_id, scope)`. Persistant → survit aux redéploiements (contrairement
à un cache mémoire). Portées : `lots`, `sales`.

## 2. Cycle

- **get** : renvoie le payload si `expires_at > NOW()` (hit, `hits++`), sinon `null` (miss).
- **set** : upsert `payload` + `expires_at = NOW() + ttl` (TTL configurable
  `param.cache.ttlSeconds`, défaut 900 s).
- **invalidate(userId[, scope])** : supprime les entrées (après un recalcul, un changement
  de poids, ou une mise à jour d'intérêt).
- **purgeExpired** : maintenance (supprime les entrées échues).

## 3. Warm-up

`RecommendationService.recalculate(limit)` : pré-calcule (force) les recommandations des
utilisateurs ayant un profil d'intérêt (invalide puis recompute) → **réchauffe** le cache en
masse. Borné (`limit`, défaut 500). Déclenché par l'admin (MFA + audit).

## 4. Snapshot

`replay` écrit un **snapshot** (`growth_recommendation_snapshots`) du résultat recalculé,
pour archivage/comparaison et **preuve de reproductibilité** (deux calculs forcés comparés).

## 5. Cache hit ratio (observabilité)

- En mémoire : `RecommendationCacheService.getStats()` → `{ hits, misses, sets, hitRatio }`.
- Persisté : `growth_recommendation_cache.hits` agrégé (dashboard `cache`).

## 6. Cohérence

Le cache est **invalidé** lors d'un recalcul global ou d'un replay. En pratique, un TTL court
(15 min par défaut) suffit à refléter l'évolution du catalogue et des intérêts sans
recalculer à chaque appel. Le calcul étant hors chemin métier, un miss n'impacte jamais une
API métier.
