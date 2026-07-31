# G2.0 — 08 · Experiments

`GrowthExperimentsPanel` — onglet `growth-experiments`. LECTURE SEULE.

## APIs
- `/admin/growth/experiments` (liste), `/experiments/dashboard` (overview + distribution + guardrails + rollbacks)

## Contenu
- **5 KPI** : expériences, running, variantes, guard rails déclenchés, affectations.
- **Table Expériences** : clé, nom, feature, statut (coloré), trafic %.
- **Répartition variantes** (sujets, dans trafic) + **Guard rails & rollbacks**.

Badge « AUCUNE EXPÉ ACTIVE ». Les actions (start/pause/rollback) restent côté API admin
(MFA) — cette vue est en lecture seule. Tables : recherche/tri/pagination/export/états.
