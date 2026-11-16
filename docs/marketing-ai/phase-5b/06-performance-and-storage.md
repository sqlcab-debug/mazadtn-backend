# Phase 5B — 06 · Performance & Storage

## Performance (§22/§28/§56) — mesurée
- Durée moyenne cycle : **144,7 ms** pour 60 lots → **~2,4 ms/lot**.
- Profil requêtes : **1 SELECT batch** + par lot (1 SELECT prev-snapshot + 1 INSERT) → **`2+N`**, **pas de N+1** « une dizaine de requêtes par lot » (§56). Latence quasi linéaire sur les 6 cycles.

## Index (§57)
8 index créés, dont `(lot_id, captured_at DESC)` (latest/AS-OF), `(sale_id, captured_at)`, `(auction_phase)`, `(captured_at)`, unique `(lot_id, bucket, snapshot_version)`. Les requêtes AS-OF / latest-by-lot / coverage s'appuient dessus.

## Locking (§58)
Le collecteur n'écrit QUE les tables temporelles (INSERT `ON CONFLICT DO NOTHING`), aucune écriture ni verrou prolongé sur les tables métier.

## Croissance DB (§23) — mesurée sur fixtures
- 361 snapshots → **286 720 octets** table+index → **~794 o/snapshot** (mesuré).

## Projections (§24) — à cadence 30 min (48 snapshots/lot/jour)
| Lots actifs | Lignes/jour | Mo/jour | Go/an |
|---|---|---|---|
| 100 | 4 800 | 3,63 | **1,3** |
| 500 | 24 000 | 18,17 | **6,48** |
| 1 000 | 48 000 | 36,35 | **12,96** |

> Ce sont des **projections** basées sur ~794 o/snapshot mesurés sur fixtures — **pas** des volumes PROD déclarés (§24/§31). MazadTN étant à volume modeste, le réel sera vraisemblablement inférieur. La rétention (24 mois) et une cadence adaptée maîtrisent la croissance.
