# G1.2A — 03 · Scoring (Score Engine)

> **Objet** : produire des **scores 0→100** par dimension, **reproductibles**, avec des
> **poids configurables** (aucune valeur codée en dur).

## 1. Modèle de score (running decay)

Pour chaque signal `(dimension, key)` à l'instant `t`, poids `w`, confiance `c` :

```
score' = décroissance(score, Δt) + w·c
       = score · 0.5^(Δt_jours / halfLifeDays) + w·c
```

- `Δt` = temps écoulé depuis le dernier signal de cette clé.
- `halfLifeDays` = paramètre configurable (`decay.halfLifeDays`, défaut 180).
- Le score brut est **borné 0→100** par saturation douce :
  `score_0_100 = 100·(1 − e^(−score / K))`, `K = score.saturationK` (défaut 50).

Monotone, borné, sans coupure brutale. **Déterministe** → reproductible.

## 2. Reproductibilité

Le repli incrémental (listener) et le **recalcul** (`recalculateUser`) utilisent **la même
formule** appliquée aux mêmes événements dans l'ordre `occurred_at` → **résultat identique**.
`growth_interest_events` est le **journal source** qui rend le recalcul déterministe.

## 3. Dimensions scorées

`category`, `city`, `region`, `seller`, `sale_type`, `price_band`, `behavior`
(+ `subcategory`/`brand`/`model`/`bailiff` réservés à un enrichissement catalogue).

## 4. Poids configurables (aucun hard-code)

Le moteur lit `growth_interest_weights` (seedée par migration) via `WeightsService` (cache
5 s) : poids par source + paramètres (`decay.halfLifeDays`, `score.saturationK`,
`confidence.default`). Modifiables en base sans redéploiement.

## 5. Modèle de données (7 tables `growth_interest_*`)

| Table | Rôle |
|-------|------|
| `growth_interest_profiles` | 1 ligne/utilisateur : top catégorie/ville/vendeur, budget, activité, segments, résumé |
| `growth_interest_scores` | score par `(user, dimension, key)` + `score_0_100` + `last_event_at` |
| `growth_interest_events` | **journal des signaux** (source reproductible du recalcul) |
| `growth_interest_history` | évolution des scores |
| `growth_interest_weights` | poids & paramètres **configurables** (seedés) |
| `growth_interest_snapshots` | snapshots de profil |
| `growth_interest_audit` | audit append-only |

Toutes additives, `CREATE TABLE IF NOT EXISTS`, aucune FK dure, vides tant que OFF.

## 6. Profil (recomposé à chaque ingestion)

`top_category`, `top_city`, `top_seller`, `budget_band` (bande dominante), `activity_level`
(dormant/low/medium/high selon volume + récence), `score_summary` (top 5 par dimension),
`event_count`, `last_activity_at`, `computed_at`. Puis **enrichissement des segments** (Phase 6).

## 7. Recalcul (admin)

- `recalculateUser(userId)` : rejoue les événements → scores + profil (idempotent).
- `recalculateAll(limit)` : borné (défaut 500 utilisateurs). SHADOW, sans effet externe.

## 8. Observabilité

`InterestScoreService.getStats()` → `{ events, signals, profilesTouched, errors }`.
