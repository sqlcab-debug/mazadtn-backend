# G1.0 — 03 · Performance (impact API < 5 ms)

> **Objectif contractuel** : l'ajout du wiring ne doit **pas ralentir les APIs**.
> Cible : **< 5 ms** d'impact par requête métier instrumentée.

## 1. Coût mesuré côté métier (chemin critique)

Sur le chemin d'une requête métier, la seule opération ajoutée est l'appel
`emitGrowth(...)`, qui se résume à :

1. construire un petit objet littéral `{ type, payload, userId }` ;
2. `EventEmitter2.emit(channel, msg)` — dépôt synchrone, **sans await** ;
3. le tout enveloppé dans un `try/catch`.

L'écouteur `@OnEvent(..., { async: true })` est **découplé** : `emit()` invoque le
handler mais **n'attend pas** sa promesse. Tout le travail Growth (gate, outbox, bus,
BullMQ, écritures shadow) s'exécute **hors de la pile de la requête métier**.

**Impact synchrone estimé : ≈ 0,01–0,05 ms** (allocation objet + dispatch en mémoire).
→ **très largement < 5 ms**, et **indépendant** de l'état de la base ou du réseau.

## 2. Double garde de coût

- **GATE en premier** : quand `growth.enabled` est **OFF** (cas PROD), l'écouteur sort à
  la première instruction (`return`) — **aucune** requête SQL, **aucune** écriture. Même
  le travail asynchrone est quasi nul.
- **Aucun appel externe** : pas de HTTP/SMTP/API tierce → aucune latence réseau possible,
  ni sur le chemin métier ni en asynchrone.

## 3. Points d'attention traités

| Risque | Mitigation |
|--------|------------|
| `emit()` bloque si un listener est lourd | Listener `async` → non attendu ; travail hors pile |
| Exception dans le listener remonte au métier | Impossible : `emitGrowth` **et** `onDomainEvent` sont en try/catch |
| Fan-out cron (`lot.activated` par lot) | Émissions in-mémoire O(n) instantanées ; le traitement shadow est gaté OFF |
| Contention DB par les écritures shadow | Gaté OFF en PROD → 0 écriture ; quand ON, écritures asynchrones hors pile |

## 4. Méthode de vérification recommandée (quand `growth.enabled` = ON en pré-prod)

1. Charger un scénario métier (ex. `placeBid`) avec et sans wiring (flag ON/OFF).
2. Comparer p50/p95/p99 de latence API (ex. via les logs ALB / APM).
3. Critère de succès : Δp95 **< 5 ms** attribuable au wiring.

> En PROD, `growth.enabled` reste **OFF** : l'impact réel est celui du §1 (émission
> instantanée non consommée), soit **négligeable**.

## 5. Empreinte mémoire / CPU

- Aucune structure persistante ajoutée côté métier (émission stateless).
- `GrowthWiringService` conserve un compteur `stats` (5 entiers) — négligeable.
- Aucune connexion Redis ouverte (lazy, non provisionné) → pas de socket supplémentaire.
