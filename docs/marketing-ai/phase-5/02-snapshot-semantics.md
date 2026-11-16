# Phase 5 — 02 · Snapshot Semantics

## Immuabilité (§5)
Un snapshot = CE QUI ÉTAIT CONNU À `captured_at`. Une fois écrit, **jamais** recalculé avec des données futures, **aucun** UPDATE silencieux du passé. L'INSERT est `ON CONFLICT (lot_id,bucket,snapshot_version) DO NOTHING` — on n'écrase pas un passé.

## Sémantique des compteurs (§13) — `counter-semantics.ts`
| Champ | Kind | Monotone | Note |
|---|---|---|---|
| lotViews | cumulative | oui | ne doit jamais décroître |
| uniqueVisitors | cumulative | oui | approx agrégée |
| registrations | cumulative | oui | — |
| bidders | cumulative | oui | distinct |
| bids | cumulative | oui | — |
| favorites | point-in-time | non | soft-delete → peut baisser légitimement |
| marketingReadiness / trackingQuality / attributionQuality | point-in-time | non | scores à T |

Cumulatif ≠ fenêtré : les métriques fenêtrées (`viewsLast24h`…) sont **dérivées** par différence de deux snapshots cumulés, jamais lues telles quelles (§13/§14).

## Checkpoints (§7) — `checkpoint-mapping.ts`
Rattachement déterministe à J-7/J-3/J-1/H-3 (+ H-1/H-0.5) selon `hoursToEnd`, avec tolérance. Le `captured_at` réel est TOUJOURS conservé ; le label n'est qu'une commodité.

## Idempotence (§11) — `snapshot-bucket.ts`
`bucket = floor(captured_at / interval)`. Deux captures d'un même lot dans le même bucket + version = **une** ligne logique.

## Horodatages distincts (§12)
`captured_at` (instant métier) ≠ `created_at` (écriture DB). On n'utilise jamais `created_at` comme substitut de l'instant métier.
