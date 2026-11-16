# Phase 5B — 02 · PREPROD DDL

## Application (§5/§6) — mesurée
- DDL Phase 5 additive/idempotente appliquée **2×**.
- Objets : 3 tables (`growth_lot_temporal_snapshot`, `growth_lot_outcome`, `growth_temporal_audit`) + **8 index** (dont l'unique `(lot_id,bucket,snapshot_version)`).
- Durées : **pass 1 = 101 ms**, **pass 2 = 7 ms** (2ᵉ passe ~15× plus rapide : tout existe déjà, `IF NOT EXISTS`).
- **Erreurs : 0** (2ᵉ passe : `already exists, skipping`).

## Sécurité
- Aucun `DROP`, aucun `ALTER` destructif (§55).
- Environnement éphémère = équivalent snapshot avant DDL ; en PROD, backup réel requis avant DDL (runbook §12).
- Aucune table métier modifiée (additif isolé).
