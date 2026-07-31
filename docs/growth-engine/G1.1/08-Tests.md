# G1.1 — 08 · Tests

> Tests unitaires déterministes (mocks, dates explicites), sans base ni Redis.

## 1. Fichiers

| Fichier | Cible | Cas |
|---------|-------|-----|
| `engine/alert-rule-engine.spec.ts` | évaluateur pur | 7 |
| `engine/frequency-capping.spec.ts` | capping | 4 |
| `engine/alert-scheduler.spec.ts` | scheduler | 3 |
| `engine/alert-match.spec.ts` | match engine (shadow) | 5 |
| `listener/alerts-shadow.listener.spec.ts` | gate listener | 4 |

## 2. Couverture des invariants

**Rule Engine** — category (liste), keyword (ILIKE), price_min/max, city/sale_type
(insensible à la casse), date (fenêtre), types relationnels → non gérés ici (false),
raisons produites.

**Frequency** — bucketKey déterministe (hour/day/week/month), allowed sous cap, blocage au
cap (hour=3), `increment` upsert les 4 fenêtres.

**Scheduler** — P0 immédiat (jamais reporté, même en heures calmes), P1 décalé (> now),
P2 en heures calmes reporté au réveil (8h Tunis).

**Match Engine (shadow)** :
- événement ciblé + consentement + fréquence OK → match `MATCHED` écrit (`shadow=true`) +
  history + audit, fréquence incrémentée ;
- consentement absent → `BLOCKED_CONSENT`, fréquence **non** incrémentée ;
- fréquence dépassée → `BLOCKED_FREQUENCY` ;
- aucun utilisateur cible → aucun match ;
- ne lève jamais si une écriture échoue.

**Listener** — double gate : growth OFF → aucun calcul ; alerts OFF → aucun calcul ;
ON+ON → délègue ; ne lève jamais si le moteur échoue.

## 3. Résultat

```
Test Suites: 5 passed, 5 total
Tests:       23 passed, 23 total
```
Commande :
```bash
NODE_OPTIONS=--max-old-space-size=2560 npx jest src/modules/growth-alerts
```

## 4. Typecheck

```bash
NODE_OPTIONS=--max-old-space-size=2560 node node_modules/typescript/bin/tsc --noEmit -p tsconfig.build.json
# → 0 erreur
```

## 5. Correspondance Phase 11

| Demandé | Couvert par |
|---------|-------------|
| Tests unitaires | rule-engine, scheduler |
| Tests intégration | match (orchestration des services) |
| Tests Shadow | match (`shadow=true`, aucun envoi) |
| Tests Consentement | match (`BLOCKED_CONSENT`) |
| Tests Frequency | frequency + match (`BLOCKED_FREQUENCY`) |
| Tests Matching | rule-engine + match |
| Tests Performance | listener async non attendu (cf. `09-Runbook` / `11-Rapport-Final`) |
| Tests Idempotence | match (pré-check dedup, recalculate rejouable) |

## 6. Limites

Les tests mockent `DataSource` : ils valident le **contrat** (statut, shadow, gating,
idempotence), pas la persistance réelle — couverte par la vérification d'observabilité en
pré-prod quand `growth.alerts.enabled` = ON.
