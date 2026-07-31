# G1.0 — 01 · Event Wiring (câblage des 11 événements P0)

> **Objet** : connecter les 11 événements métier P0 au Growth Engine **sans modifier
> aucune règle métier**, **sans ralentir les APIs** (< 5 ms), **sans appel externe**,
> **sans notification utilisateur**. Tout reste **Shadow / Monitor-Only / Audité**.

## 1. Principe de découplage

Le métier n'importe **rien** du module Growth. Il émet sur le bus in-process
`EventEmitter2` (primitive plateforme, déjà globale via `EventEmitterModule.forRoot`)
au travers d'un **pont neutre** :

- `src/common/growth-events.ts` → `emitGrowth(emitter, type, payload, userId?)`
  - **fire-and-forget** : `EventEmitter2.emit()` n'attend pas l'écouteur async → la
    pile métier retourne immédiatement.
  - **ne lève JAMAIS** (try/catch interne) → une panne du bus n'impacte pas le métier.
  - canal unique : `GROWTH_EVENT_CHANNEL = 'growth.domain-event'`.

Côté Growth, `GrowthWiringService` (module `growth-engine/wiring/`) s'abonne via
`@OnEvent(GROWTH_EVENT_CHANNEL, { async: true })`. Voir `02-Shadow-Workers.md`.

```
[métier] --emitGrowth()--> EventEmitter2 (in-proc) --@OnEvent async--> GrowthWiringService (SHADOW)
   |                                                                          |
   +-- retourne immédiatement (aucun await)                                  +-- Outbox + Bus + BullMQ + growth_* (jamais externe)
```

## 2. Les 11 événements et leurs points de câblage

| # | Événement (`type`) | Fichier métier | Méthode | Déclenchement |
|---|--------------------|----------------|---------|---------------|
| 1 | `user.registered` | `auth/auth.service.ts` | `register()` | après `save()` + auto-enroll CRM + CGV |
| 2 | `user.email_verified` | `auth/auth.service.ts` | `verifyEmail()` (lien) + `verifyEmailCode()` (code 6 chiffres) | après passage `status='active'` |
| 3 | `sale.published` | `sales/sales.service.ts` | `activate()` + `supervisorPublish()` | après `status='active'` + locks financiers |
| 4 | `sale.activated` | `cron/sales.cron.ts` | `autoActivateSales()` | après UPDATE `sales → active` (par vente activée) |
| 5 | `lot.activated` | `cron/sales.cron.ts` | `autoActivateSales()` | après cascade `lots → active` (`RETURNING id`, par lot) |
| 6 | `bid.placed` | `bids/bids.service.ts` | `placeBid()` | après commit de la transaction d'enchère |
| 7 | `bid.outbid` | `bids/bids.service.ts` | `placeBid()` | si un enchérisseur précédent est dépassé |
| 8 | `payment.created` | `payments/payments.service.ts` | `createFromLot()` | après création du paiement (statut `pending`) |
| 9 | `payment.overdue` | `payments/payments.service.ts` | `markAsOverdue()` + `autoMarkOverdue()` (cron) | après passage `status='overdue'` |
| 10 | `payment.completed` | `payments/payments.service.ts` | `processPayment()` (acheteur) + `markAsPaid()` (admin) | après passage `status='paid'` |
| 11 | `user_alert.matched` | `user-alerts/user-alerts.service.ts` | `processAlerts()` | après envoi email d'alerte (lots correspondants) |

> Les noms de `type` sont **exactement** ceux de l'enum `GrowthEventType`
> (`growth-foundations/growth.constants.ts`) et des schémas seedés dans
> `growth_event_schemas` (registre G0.3). Un mismatch = compté `invalidSchema` mais
> jamais bloquant.

## 3. Charges utiles (payloads) — aucune PII directe

Les payloads ne transportent que des **identifiants, montants, rôles, compteurs**.
Aucun email / nom / téléphone. Défense en profondeur : le shadow worker retire en
plus toute clé listée `forbidden` dans le schéma (cf. `02-Shadow-Workers.md`).

Exemples :

```ts
// bids.service.ts (après commit)
emitGrowth(this.eventEmitter, 'bid.placed',
  { lotId, bidId, amount: Number(amount), bidderUserId }, bidderUserId);

// payments.service.ts (createFromLot)
emitGrowth(this.eventEmitter, 'payment.created',
  { paymentId, lotId, winnerUserId, totalAmount: Number(totalAmount) }, winnerUserId);

// sales.cron.ts (autoActivateSales)
emitGrowth(this.eventEmitter, 'sale.activated', { saleId, via: 'cron' }, null);
emitGrowth(this.eventEmitter, 'lot.activated',  { lotId,  via: 'cron' }, null);
```

## 4. Règle d'or de placement

`emitGrowth()` est **toujours** appelé :
1. **APRÈS** l'opération métier réussie (commit / save / update effectif),
2. **hors** de toute transaction critique,
3. **sans** `await` sur un traitement Growth (l'émission est synchrone et instantanée,
   l'écouteur tourne hors pile).

Aucune règle métier n'a été modifiée. Les seules retouches non-émission :
- `bids.service.ts` : ajout de `bidderUserId` à l'objet `emailData.outbid` (donnée déjà
  disponible, pour tracer l'enchérisseur dépassé — sans changer l'email envoyé).
- `sales.cron.ts` : ajout de `RETURNING id` sur l'UPDATE de cascade des lots (récupère
  les IDs activés pour émettre `lot.activated` — aucun changement de comportement SQL).
