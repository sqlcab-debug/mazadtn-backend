# G1.2B — 08 · Tests

> Tests unitaires déterministes (mocks, dates explicites), sans base ni Redis.

## 1. Fichiers

| Fichier | Cible | Cas |
|---------|-------|-----|
| `scoring/heuristic-scorer.spec.ts` | scoring (pur) + explicabilité + reproductibilité | 7 |
| `engine/recommendation-cache.spec.ts` | cache (TTL, hit/miss, invalidation) | 5 |
| `engine/recommendation.service.spec.ts` | orchestration (gate, calcul, cache, replay) | 5 |

## 2. Couverture des invariants

**Scorer** — score borné 0→100 ; catégorie 30×0.8 = 24 pts ; segment auto = 12 pts ; **somme
des points = score** ; **reproductible** (score + explication identiques) ; lot froid < lot
chaud mais > 0 ; lot clôturé → disponibilité 0 pt.

**Cache** — hit si frais (+hits), miss sinon, set (upsert TTL), invalidate (suppression),
`hitRatio = hits/(hits+misses)`.

**Service** — gate OFF → `disabled`, aucun calcul ; ON → calcule/classe/explique/met en
cache (L1 fort avant L2 froid) ; **cache hit** → aucune requête supplémentaire ; **replay
reproductible** (deux calculs forcés identiques) ; scope `sales` → agrégé par vente.

## 3. Résultat

```
Test Suites: 3 passed, 3 total
Tests:       17 passed, 17 total
```
Non-régression G1.0+G1.1+G1.2A : **61 tests** verts.
Commande :
```bash
NODE_OPTIONS=--max-old-space-size=2560 npx jest src/modules/growth-recommendations
```

## 4. Typecheck

```bash
NODE_OPTIONS=--max-old-space-size=2560 node node_modules/typescript/bin/tsc --noEmit -p tsconfig.build.json
# → 0 erreur
```

## 5. Correspondance Phase 9

| Demandé | Couvert |
|---------|---------|
| Tests unitaires | scorer, cache |
| Tests scoring | scorer |
| Tests reproductibilité | scorer + service (replay) |
| Tests cache | cache + service (hit) |
| Tests replay | service (`replay`) |
| Tests Shadow | service (aucune sortie externe, `disabled` si OFF) |
| Tests API | routes montées + protégées (smoke déploiement) |
| Tests Dashboard | agrégats (mocks) + smoke |
| Tests Performance | `computeMs` mesuré ; calcul hors chemin métier |

## 6. Limites

Les tests mockent `DataSource` : ils valident le **contrat** (scoring, explication, cache,
gating, reproductibilité), pas la persistance réelle — couverte par la vérification
d'observabilité en pré-prod quand `growth.recommendations.enabled` = ON.
