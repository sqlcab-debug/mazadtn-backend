# G1.1 — 03 · Matching (Match Engine)

## 1. Entrée

`AlertMatchService.processEvent(msg)` reçoit un `GrowthDomainMessage` (`type`, `payload`,
`userId`, `correlationId?`) déjà **gaté** par le listener. Ne lève jamais.

## 2. Deux familles d'événements

| Famille | Événements | Sélection des candidats |
|---------|-----------|-------------------------|
| **Ciblés utilisateur** | `bid.outbid`, `payment.*`, `user.registered`, `user.email_verified`, `user_alert.matched` | 1 candidat = utilisateur porté par le payload |
| **Catalogue** | `sale.published`, `sale.activated`, `lot.activated`, `bid.placed` | fan-out : règles satisfaites + favoris |

### Événements ciblés → raison
- `bid.outbid` → `previousBidderUserId` — « Vous avez été dépassé sur une enchère » (P0)
- `payment.created` → `winnerUserId` — « Un paiement est à régler » (P0)
- `payment.overdue` → `winnerUserId` — « Paiement en retard » (P0)
- `payment.completed` → `winnerUserId` — « Paiement confirmé » (P0)
- `user.registered` / `user.email_verified` → onboarding (P3)
- `user_alert.matched` → « Des lots correspondent à votre alerte » (P1)

### Événements catalogue → contexte(s)
- `lot.activated` / `bid.placed` (payload.lotId) → 1 contexte de lot.
- `sale.published` / `sale.activated` (payload.saleId) → contextes des lots de la vente
  (borné à `MAX_LOTS_PER_SALE = 100`).
- Règles à attributs actives (`MAX_ACTIVE_RULES = 2000`) évaluées ; **une** correspondance
  par `(user, rule)` et par événement. Favoris : utilisateurs ayant un lot en favori
  (best-effort, `MAX_FAVORITE_USERS = 500`).

## 3. Écriture d'un match (SHADOW)

Pour chaque candidat, `recordMatch()` :
1. **Idempotence d'abord** : pré-check `(event_id, user_id, rule_id)` → si déjà présent,
   sortie sans effet (aucune fréquence consommée) → **recalculate rejouable**.
2. **Consentement** (`AlertConsentService`) → sinon `BLOCKED_CONSENT`.
3. **Fréquence** (`FrequencyCappingService`) → sinon `BLOCKED_FREQUENCY`, sinon `MATCHED`
   (+ incrément des compteurs).
4. **Planification** (`AlertSchedulerService`) → `scheduled_at`.
5. Écrit `growth_alert_matches` (`shadow=true`) + `growth_alert_history` + `growth_alert_audit`.

**AUCUN envoi.** Le match dit seulement *qui/pourquoi/canal/priorité/quand*.

## 4. Identifiant d'événement (idempotence)

`event_id = correlationId` si présent, sinon empreinte SHA-256 de `type|payload|userId`
(40 hex). Deux fois le même événement (replay/recalculate) → un seul match.

## 5. Bornes anti fan-out

`MAX_LOTS_PER_SALE=100`, `MAX_ACTIVE_RULES=2000`, `MAX_FAVORITE_USERS=500`. Toutes les
requêtes de contexte sont en try/catch (une table absente → skip, jamais d'erreur).

## 6. Observabilité

`AlertMatchService.getStats()` → `{ events, candidates, matched, blockedConsent,
blockedFrequency, errors }` (compteurs mémoire depuis le boot), exposés côté admin.
