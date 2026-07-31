# G1.0 — 02 · Shadow Workers

> **Objet** : décrire le traitement **Shadow / Monitor-Only** des événements câblés.
> Aucune action externe (Email/SMS/Push/WhatsApp/Meta/GA4/Brevo/IA/SEO/Feed). Les
> écritures se limitent aux tables `growth_*` autorisées + audit.

## 1. Composant

`src/modules/growth-engine/wiring/growth-wiring.service.ts` — `GrowthWiringService`.

Abonnement : `@OnEvent(GROWTH_EVENT_CHANNEL, { async: true })` → l'écouteur est
**asynchrone** : `emit()` côté métier retourne sans l'attendre. L'écouteur **ne lève
jamais** (tout est en try/catch ; en cas d'échec → `stats.rejected++` + `logger.warn`).

## 2. Pipeline de traitement (par événement)

```
onDomainEvent(msg)
 ├─ 1) GATE  : if (!config.isEnabled()) return;      // Growth OFF → sortie immédiate, 0 écriture
 ├─ 2) BaseEvent (GenericEvent) + :
 │      ├─ outbox.enqueue(event)      // durable, at-least-once (no-op si Growth OFF en amont)
 │      ├─ bus.publish(event)         // EventBus in-proc
 │      └─ producer.add(queue, ...)   // BullMQ (no-op sans Redis — non provisionné)
 └─ 3) shadowProcess(eventId, msg)    // SHADOW WORKER inline (fonctionne SANS Redis)
        ├─ valide schema/version (growth_event_schemas, version=1)
        ├─ retire la PII interdite (schema.forbidden) du payload
        ├─ vérifie le consentement 'ads' (INFORMATIF, jamais bloquant, aucun envoi)
        └─ écrit UNIQUEMENT :
             • growth_tracking_events (destination='INTERNAL_ANALYTICS', shadow=true, status='SHADOW')
             • growth_governance_audit (action='event_shadow_processed')
```

## 3. Garanties « Monitor-Only »

- **Destination unique** : `INTERNAL_ANALYTICS`. Aucun connecteur externe n'est appelé.
- **`shadow = true`** sur chaque ligne de tracking → jamais consommé par un émetteur réel.
- **Consentement informatif** : `consent.hasConsent(userId, 'ads')` est enregistré
  (`consent_ok`) mais **ne conditionne aucun envoi** (il n'y a aucun envoi).
- **PII strip** : toute clé du payload listée dans `schema_json.forbidden` est retirée
  avant écriture (défense en profondeur ; les payloads métier n'en contiennent déjà pas).
- **BullMQ no-op** : Redis n'est pas provisionné → `producer.add` est inerte. Le shadow
  worker **inline** garantit le traitement sans file (idempotent par `eventId`).

## 4. Feature flags (tout OFF par défaut)

| Flag (`GrowthConfigService`) | Défaut | Effet |
|------------------------------|--------|-------|
| `growth.enabled` | **OFF** | GATE global : OFF → `onDomainEvent` sort immédiatement |
| `growth.monitor_only` | **ON** | Empêche toute capacité active |
| `growth.tracking.enabled` | OFF | Réservé aux conscommateurs de tracking (non requis en shadow) |
| `growth.external_calls.enabled` | OFF | **Verrou dur** : aucun appel externe possible tant que OFF |

En PROD, `growth.enabled` reste **OFF** → **aucune** écriture `growth_*` n'est produite
par le wiring (coût strictement nul au-delà de l'émission instantanée côté métier).

## 5. Statistiques en mémoire

`GrowthWiringService.getStats()` → `{ received, processed, rejected, invalidSchema, piiStripped }`.
Exposées via `GET /api/admin/growth/wiring/stats` (cf. `04-Observability.md`).

## 6. Tables écrites (rappel — toutes créées en G0.2/G0.3, DDL idempotent au boot)

- `mazadtn.growth_tracking_events` — événements shadow (analytics interne).
- `mazadtn.growth_governance_audit` — piste d'audit (`event_shadow_processed`).
- `mazadtn.outbox_events` — outbox durable (via `OutboxService`).

Aucune écriture dans les modules **critiques** (Legal, LegalDocuments, Payments métier,
FinancialSettlement, Security, Versioning). Le wiring ne fait qu'**émettre** depuis eux.
