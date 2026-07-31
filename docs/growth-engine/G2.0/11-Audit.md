# G2.0 — 11 · Audit

`GrowthAuditPanel` — onglet `growth-audit`. LECTURE SEULE.

## API
- `/admin/growth/governance/audit` → journal append-only

## Contenu
Table du **journal de gouvernance** : date, action, rôle acteur, cible, détails (JSON tronqué).
Recherche (action/rôle/cible), tri, pagination, export CSV/Excel, états.

Couvre : recalculs, replays, rollbacks, activations, bascules de flags, kill-switch — toutes
les décisions sensibles du Growth Engine sont tracées et consultables ici.
