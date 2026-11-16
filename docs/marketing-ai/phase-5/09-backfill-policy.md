# Phase 5 — 09 · Backfill Policy

Code : `backfill-audit.ts`, `TemporalGrowthDataService.backfillAudit()`.

## Règle absolue (§32/§34) — NO SYNTHETIC HISTORY
On ne **fabrique jamais** l'historique manquant. **Interdit** de prendre un compteur actuel et de le répartir artificiellement sur J-7/J-3/J-1. Un backfill n'est possible **que** si des événements historiques horodatés permettent réellement de reconstruire une métrique.

## Audit de reconstructibilité (§33) — read-only
`backfillAudit()` classe chaque champ (en vérifiant la présence de colonnes `created_at` réelles) :
| Champ | Reconstructibilité | Raison |
|---|---|---|
| bids / bidders | RECONSTRUCTIBLE (si `bids.created_at`) | COUNT ≤ T depuis les enchères horodatées |
| registrations | RECONSTRUCTIBLE si `sale_registrations.created_at` | sinon non fiable |
| favorites | PARTIELLEMENT | via `lot_favorites.created_at/deleted_at` |
| **lotViews** | **NOT_RECONSTRUCTIBLE** | compteur cumulé sans journal de vues horodatées |
| uniqueVisitors | NOT_RECONSTRUCTIBLE | non historisé par lot |

## Conséquence
`view_count`/`unique_visitors` (le cœur du blocage GATE 6) ne sont **pas** reconstructibles → la collecte doit se faire **en avant** (à partir de maintenant). Le flag `growth.temporalCollection.backfill.enabled` reste OFF ; aucun backfill synthétique n'est implémenté.
