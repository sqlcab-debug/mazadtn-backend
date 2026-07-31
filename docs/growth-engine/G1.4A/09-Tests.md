# G1.4A — 09 · Tests

> Tests unitaires déterministes (mocks), sans base ni Redis.

## 1. Fichiers

| Fichier | Cible | Cas |
|---------|-------|-----|
| `engine/traffic-splitter.spec.ts` | rollout déterministe / stabilité | 6 |
| `engine/audience.spec.ts` | matching d'audience | 7 |
| `engine/experiment-state.spec.ts` | machine d'état | 4 |
| `engine/feature-decision.spec.ts` | décision (gate/audience/trafic/variante/cache) | 7 |
| `guardrails/guardrails.spec.ts` | seuils + rollback automatique | 5 |

## 2. Couverture des invariants

**Rollout** — bucket déterministe ; variante **stable** (×3) ; trafic 0 %→0, 100 %→tous,
10 %→~10 %, poids 50/50→~50/50 ; aucune variante pondérée → control.

**Audience** — aucune règle → tous ; all ; anonymous ; new_users/buyers/sellers ; segment ;
country/language/device/region (casse + liste) ; multi-règles = OR.

**State machine** — transitions valides/invalides ; `assertTransition` lève ; états terminaux.

**Feature Decision** — growth OFF → control ; plateforme OFF → control ; aucune expérience →
control ; running+audience+trafic 100 % → variante assignée + persistée ; **cache réutilisé
(stabilité)** ; hors trafic → control ; audience exclue → control.

**Guard Rails** — `isBreached` above/below ; seuil dépassé + rollback → **rollback appelé** ;
non dépassé → aucune action ; métrique absente → ignorée ; ne lève jamais.

## 3. Résultat

```
Test Suites: 5 passed, 5 total
Tests:       29 passed, 29 total
```
Non-régression Growth (G1.0→G1.4) : **129 tests** verts.
Commande :
```bash
NODE_OPTIONS=--max-old-space-size=2560 npx jest src/modules/growth-experiments
```

## 4. Typecheck

```bash
NODE_OPTIONS=--max-old-space-size=2560 node node_modules/typescript/bin/tsc --noEmit -p tsconfig.build.json
# → 0 erreur
```

## 5. Correspondance Phase 11

| Demandé | Couvert |
|---------|---------|
| Tests unitaires | splitter, audience, state |
| Tests rollout | traffic-splitter |
| Tests audience | audience |
| Tests stabilité | traffic-splitter + feature-decision (cache) |
| Tests rollback | guardrails |
| Tests métriques | métriques via guardrails (latestValue) + service |
| Tests dashboard | agrégats + smoke |
| Tests API | routes montées + protégées (smoke) |
| Tests performance | décision O(1) + hachage ; cron gaté |

## 6. Limites

Mocks `DataSource` : valident le **contrat** (déterminisme, gating, transitions, guard rails),
pas la persistance réelle — couverte par la vérif d'observabilité en pré-prod.
