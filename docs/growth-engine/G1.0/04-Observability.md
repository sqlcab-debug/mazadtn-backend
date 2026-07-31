# G1.0 — 04 · Observabilité

> **Objet** : suivre le wiring et le traitement shadow **sans** exposer de PII, en
> lecture seule, via l'API d'administration Growth (ADMIN/SUPER_ADMIN).

## 1. Endpoint dédié

`GET /api/admin/growth/wiring/stats` — `GrowthEngineAdminController.wiringStats()`.

Réponse :

```json
{
  "wiring":  { "received": 0, "processed": 0, "rejected": 0, "invalidSchema": 0, "piiStripped": 0 },
  "outbox":  { "PENDING": 0, "PROCESSING": 0, "PROCESSED": 0, "FAILED": 0, "DEAD": 0 },
  "shadowEvents": [ { "event_type": "bid.placed", "n": 0 }, ... ]   // agrégat par type, INTERNAL_ANALYTICS
}
```

- `wiring` = compteurs en mémoire de `GrowthWiringService` (depuis le dernier boot).
- `outbox` = `OutboxService.countByStatus()` (durable).
- `shadowEvents` = agrégat `growth_tracking_events` (destination `INTERNAL_ANALYTICS`),
  **groupé par `event_type`** — jamais de contenu individuel, jamais de PII.

## 2. Tableau de bord Growth (lecture seule, G0.3)

`GET /api/admin/growth/dashboard/*` — inchangé en G1.0, alimenté par les mêmes tables :
- `dashboard/overview`, `dashboard/events`, `dashboard/segments`, `dashboard/campaigns`,
  `dashboard/consents`, `dashboard/kpis`, `dashboard/health`.

Le wiring alimente `growth_tracking_events` (quand `growth.enabled` = ON) → les vues
`events` / `overview` reflètent l'activité shadow.

## 3. Piste d'audit

`GET /api/admin/growth/governance/audit` → dernières entrées `growth_governance_audit`,
dont `action = 'event_shadow_processed'` (détails : `eventId`, `valid`, `piiStripped`,
`consentAds`). Aucune donnée personnelle.

## 4. Logs applicatifs

- `GrowthWiring` (Nest Logger) : `warn` uniquement sur échec non bloquant
  (`onDomainEvent(<type>) échec (non bloquant): <message>`).
- Aucun log de payload complet (pas de fuite PII).

## 5. Sécurité d'accès

Toutes les routes `admin/growth/*` : `JwtAuthGuard + RolesGuard` (ADMIN/SUPER_ADMIN),
mutations en `+ MfaEnforcementGuard`. `wiring/stats` est en **lecture seule**.

## 6. Signaux de santé à surveiller (quand activé en pré-prod)

| Signal | Lecture | Seuil d'alerte |
|--------|---------|----------------|
| `wiring.rejected` croissant | `wiring/stats` | > 0 soutenu → investiguer logs |
| `outbox.FAILED` / `DEAD` | `wiring/stats` | > 0 → relais/consommateur en défaut |
| `wiring.invalidSchema` | `wiring/stats` | > 0 → schéma manquant/désynchronisé |
| Δ latence API p95 | APM / ALB | > 5 ms → régression (cf. `03-Performance.md`) |
