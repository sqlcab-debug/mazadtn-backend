# G1.3 — 08 · Tests

> Tests unitaires déterministes (mocks), sans base ni Redis.

## 1. Fichiers

| Fichier | Cible | Cas |
|---------|-------|-----|
| `alerts-shadow-consumer.spec.ts` | Smart Alerts shadow | 4 |
| `homepage-shadow.spec.ts` | Homepage shadow | 6 |
| `fallback.spec.ts` | fallback explicable | 2 |
| `feedback.spec.ts` | feedback skeleton | 4 |
| `quality-metrics.spec.ts` | métriques qualité | 2 |

## 2. Couverture des invariants

**Smart Alerts shadow** — gate OFF → skip (aucune reco, aucune décision) ; lot recommandé →
`alert_enriched` (rang/score) ; lot non recommandé → `alert_not_recommended` ; ne modifie
jamais l'alerte, ne lève jamais.

**Homepage shadow** — gate OFF → `disabled` ; profil → personnalisé ; sans profil → fallback ;
anonyme → fallback anonyme ; journalise les expositions **si** exposure ON, **pas** sinon.

**Fallback** — items anonymes + listes supplémentaires (populaires / proches fin / récents) +
raison explicable.

**Feedback** — gate OFF → non enregistré ; type invalide → 400 ; ids non-UUID ignorés
(sanitisation) ; tous les types du squelette acceptés.

**Quality** — les 8 métriques calculées + persistées (1 ligne/métrique) ; ne lève jamais
(repli 0).

## 3. Résultat

```
Test Suites: 5 passed, 5 total
Tests:       18 passed, 18 total
```
Non-régression Growth (G1.0→G1.2B) : **96 tests** verts (dont G1.1 alerts 23/23 malgré le
constructeur élargi).
Commande :
```bash
NODE_OPTIONS=--max-old-space-size=2560 npx jest src/modules/growth-recommendations-activation
```

## 4. Typecheck

```bash
NODE_OPTIONS=--max-old-space-size=2560 node node_modules/typescript/bin/tsc --noEmit -p tsconfig.build.json
# → 0 erreur
```

## 5. Correspondance Phase 10

| Demandé | Couvert |
|---------|---------|
| Smart Alerts integration shadow | alerts-shadow-consumer |
| Homepage shadow | homepage-shadow |
| fallback | fallback |
| exposure logging | homepage-shadow (exposure ON/OFF) |
| feedback skeleton | feedback |
| quality metrics | quality-metrics |
| feature flags | gates dans chaque consommateur |
| rollback | flags OFF → skip/disabled (testé) |
| no external calls | aucune sortie réseau (par construction + revue) |
| no regression | 96 tests Growth verts + smoke PROD |

## 6. Limites

Mocks `DataSource` : valident le **contrat** (gating, décisions, sanitisation, métriques),
pas la persistance réelle — couverte par la vérification d'observabilité en pré-prod.
