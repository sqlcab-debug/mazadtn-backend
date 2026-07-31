# G2.0 — 10 · Monitoring

`GrowthMonitoringPanel` — onglet `growth-monitoring`. LECTURE SEULE.

## APIs
- `/admin/growth/health`, `/admin/growth/queues`, `/admin/growth/outbox`, `/admin/growth/wiring/stats`

## Contenu
- **5 KPI** : API (OK), Redis (configuré/non), Workers (ON/OFF), events traités, outbox pending.
- **Composants** : pastilles de santé (API / Redis / BullMQ / Outbox).
- **Wiring** : compteurs mémoire (reçus/traités/rejetés/…).
- **Table Outbox par statut**.

CPU/RAM détaillés et métriques Redis fines = réserve infra (nécessite Redis provisionné +
exporter métriques). L'ossature d'affichage est prête. Export CSV/Excel, états.
