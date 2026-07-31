# G1.0 — 05 · Tests

> **Objet** : couverture des invariants du wiring et du shadow worker. Tests unitaires
> déterministes, sans base ni Redis (mocks).

## 1. Fichiers de test

| Fichier | Cible | Cas |
|---------|-------|-----|
| `src/common/growth-events.spec.ts` | `emitGrowth()` | 4 |
| `src/modules/growth-engine/wiring/growth-wiring.service.spec.ts` | `GrowthWiringService` | 5 |

## 2. `emitGrowth()` (pont neutre)

1. **Émet un message normalisé** `{ type, payload, userId }` sur `GROWTH_EVENT_CHANNEL`.
2. **Normalise `userId` absent → `null`**.
3. **Ne lève jamais** si l'emitter est `null`/`undefined` (fire-and-forget).
4. **Ne lève jamais** si `emit()` jette (le métier n'est jamais bloqué).

## 3. `GrowthWiringService` (shadow)

1. **Growth OFF → aucune écriture** : gate court-circuit, `outbox/bus/producer/ds.query`
   jamais appelés, `stats.received = 0`.
2. **Growth ON → pipeline complet** : `outbox.enqueue` + `bus.publish` + `producer.add`
   appelés 1×, **2 écritures** `growth_*` (tracking `INTERNAL_ANALYTICS` + `'SHADOW'`,
   audit), `stats.processed = 1`.
3. **PII interdite retirée** : une clé `forbidden` (`email`) est absente du payload
   sérialisé écrit ; `stats.piiStripped = 1`.
4. **Ne lève jamais si une écriture interne échoue** : `outbox.enqueue` rejeté →
   `onDomainEvent` résout quand même ; `stats.rejected = 1`.

## 4. Résultat d'exécution

```
Test Suites: 2 passed, 2 total
Tests:       8 passed, 8 total
```

Commande :
```bash
NODE_OPTIONS=--max-old-space-size=2560 npx jest \
  src/common/growth-events.spec.ts \
  src/modules/growth-engine/wiring/growth-wiring.service.spec.ts
```

## 5. Typecheck

```bash
NODE_OPTIONS=--max-old-space-size=2560 node node_modules/typescript/bin/tsc --noEmit -p tsconfig.build.json
# → 0 erreur
```

## 6. Non-régression des modules touchés

- `src/modules/cron/autoclose-extract.f0-8j.spec.ts` → **PASS** (10 tests avec invoice).
- `src/modules/payments/invoice-number.f0-8j.spec.ts` → **PASS**.
- `src/modules/sales/sales.service.spec.ts` → 35 PASS / **2 FAIL préexistants** liés au
  **gate huissier « NULL fermé » (fix sécurité 2026-05-23)** : les cas « legacy Flow A
  sans legal_review » attendent l'ancien comportement permissif, désormais interdit.
  **Sans rapport avec G1.0** — le wiring n'ajoute que des `emitGrowth()` après retour ;
  aucune ligne du gate juridique n'a été touchée. À corriger hors périmètre (mettre les
  tests en phase avec le comportement durci).

## 7. Limites connues

- Les tests unitaires mockent `DataSource` : ils valident le **contrat** d'écriture
  (destination, shadow, PII strip), pas la persistance réelle (couverte par la vérif
  d'observabilité en pré-prod quand `growth.enabled` = ON).
- Aucun test e2e sur les 11 points de câblage individuels : le pont est unique
  (`emitGrowth`) et testé isolément ; les points d'appel sont vérifiés par typecheck +
  revue (cf. `01-Event-Wiring.md`).
