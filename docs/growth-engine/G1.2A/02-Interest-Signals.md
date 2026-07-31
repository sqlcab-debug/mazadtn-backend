# G1.2A — 02 · Interest Signals

> **Objet** : dériver des **signaux d'intérêt** à partir des seuls événements G1.0.
> Chaque signal porte : **dimension, clé, source, poids, confiance** (et sa date via l'événement).

## 1. Sources (10 événements G1.0, aucun nouveau)

`user.registered`, `user.email_verified`, `sale.published`, `sale.activated`,
`lot.activated`, `bid.placed`, `bid.outbid`, `payment.created`, `payment.completed`,
`user_alert.matched`.

**Événements porteurs d'utilisateur** (produisent des signaux) : `user.registered`,
`user.email_verified`, `bid.placed`, `bid.outbid`, `payment.created`, `payment.completed`,
`user_alert.matched`. Les événements « catalogue » sans utilisateur (`sale.*`, `lot.activated`)
ne produisent aucun signal direct (pas de cible) — ils servent le contexte.

## 2. Résolution de l'utilisateur cible

| Événement | Utilisateur |
|-----------|-------------|
| `bid.placed` | `bidderUserId` |
| `bid.outbid` | `previousBidderUserId` |
| `payment.created` / `payment.completed` | `winnerUserId` |
| `user.registered` / `user.email_verified` / `user_alert.matched` | `userId` |

## 3. Dimensions calculées (Phase 3)

À partir du **contexte de lot** (lecture seule `lots` + `sales`) quand l'événement
référence un lot :

| Dimension | Clé | Confiance |
|-----------|-----|-----------|
| `category` | `category_id` | 1.0 |
| `seller` | `seller_id` | 1.0 |
| `region` | `location_governorate` | 1.0 |
| `city` | `location_city` | 1.0 |
| `sale_type` | `sale_type` | 0.9 |
| `price_band` | bande de prix (`0-1k`…`100k+`) | 0.8 |
| `behavior` | compteur (`bids`,`outbids`,`won`,`payments`,`alerts_triggered`,`recency`) | 1.0 |

`subcategory`, `brand`, `model`, `bailiff` sont prévus mais nécessitent un enrichissement
catalogue (pas de colonne dédiée aujourd'hui) → non émis pour l'instant. `Lots consultés`,
`Temps passé`, `Favoris` sont marqués « si disponible » (pas d'événement source aujourd'hui).

## 4. Attributs d'un signal

`{ dimension, key, source, weight, confidence }` + date (celle de l'événement). Le **poids**
provient de `WeightsService` (table `growth_interest_weights`, configurable) selon la source ;
la **confiance** dépend de la dimension. **Aucune valeur codée en dur** dans le calcul.

## 5. Poids par défaut (SEED, configurables)

| Source | Poids |
|--------|-------|
| `payment.completed` | 10 |
| `payment.created` | 8 |
| `bid.placed` | 5 |
| `user_alert.matched` | 4 |
| `bid.outbid` | 3 |
| `user.registered` / `user.email_verified` | 1 |

Paramètres de calcul (même table) : `decay.halfLifeDays=180`, `score.saturationK=50`,
`confidence.default=1`. Modifiables sans redéploiement (relecture cache 5 s).

## 6. Robustesse

Le contexte de lot est lu en try/catch (lot absent → aucun signal catalogue, jamais
d'erreur). Un événement sans utilisateur → aucun signal. Ne bloque jamais le métier.
