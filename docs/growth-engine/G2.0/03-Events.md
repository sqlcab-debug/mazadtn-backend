# G2.0 — 03 · Event Wiring

`GrowthWiringPanel` — onglet `growth-wiring`. LECTURE SEULE.

## APIs
- `/admin/growth/wiring/stats` → `{ wiring:{received,processed,rejected,invalidSchema,piiStripped}, outbox:{…}, shadowEvents:[{event_type,n}] }`
- `/admin/growth/queues`, `/admin/growth/health`

## Contenu
- **5 KPI** : reçus, traités, rejetés, schéma invalide, PII retirée.
- **Outbox par statut** (PENDING/PROCESSING/PROCESSED/FAILED/DEAD).
- **Queues BullMQ** (brut JSON — inerte tant que Redis non provisionné).
- **Table « Événements shadow par type »** (recherche/tri/pagination/export CSV+Excel).

## Notes
Les métriques temps réel fines (events/min, P95/P99, DLQ, retry, latence) dépendent de
Redis/BullMQ provisionnés. Tant que Redis est absent, ces indicateurs restent à 0 (affichés
honnêtement). La structure d'affichage est prête à les recevoir.
