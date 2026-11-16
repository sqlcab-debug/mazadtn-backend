# Phase 5 — 03 · AS-OF & Leakage

## AS-OF (§6) — `as-of.ts` / `getSnapshotAsOf`
`getSnapshotAsOf(lotId, ts)` retourne le **dernier snapshot réellement connu ≤ ts**. On ne prend JAMAIS les données actuelles en prétendant qu'elles existaient à cette date.

Preuve (§57, E2E) : snapshots à −4h (views=10) et −2h (views=25). AS-OF −3h → **10**, AS-OF −1h → **25** — jamais la valeur présente.

## Frontière anti-fuite (§25/§58)
- Le snapshot ne contient **aucun** champ d'issue future (winner/finalBid/payment/commission) — vérifié : les colonnes de `growth_lot_temporal_snapshot` n'incluent aucun de ces champs.
- Les outcomes vivent dans une **table séparée** (`growth_lot_outcome`), remplie après clôture.
- **Aucune vue SQL** ne joint automatiquement outcomes et snapshots historiques (§25).
- Le dataset builder GATE 6 applique en plus son propre `leakage-guard` au moment de la jointure.

## Manual capture (§42/§43)
La capture manuelle est **toujours NOW**. L'API `/capture` n'accepte **aucun** paramètre de date ; tout `capturedAt`/`date`/`ts` → **400** (backdating interdit, §80/§65).
