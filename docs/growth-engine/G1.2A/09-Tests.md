# G1.2A — 09 · Tests

> Tests unitaires déterministes (mocks, dates explicites), sans base ni Redis.

## 1. Fichiers

| Fichier | Cible | Cas |
|---------|-------|-----|
| `engine/interest-decay.spec.ts` | décroissance (pur) | 5 |
| `engine/segment-enrichment.spec.ts` | segments (pur) | 7 |
| `engine/interest-signal.spec.ts` | extraction des signaux | 4 |
| `engine/interest-score.spec.ts` | scoring + reproductibilité | 4 |
| `listener/interests-shadow.listener.spec.ts` | gate listener | 4 |

## 2. Couverture des invariants

**Décroissance** — facteur demi-vie (0.5 à halfLife, 0.25 à 2×), `applyDecay`, `accumulate`
(= décroissance + poids·confiance), `normalize0100` borné [0,100] monotone, **reproductibilité**
(même flux → même score).

**Segments** — pro/occasionnel selon achats, budget élevé/faible, très actif/faible activité,
collectionneur (concentration), spécialiste auto/immobilier (nom de catégorie).

**Signaux** — `bid.placed` → utilisateur + dimensions catalogue + comportement + bande de
prix correcte ; événement catalogue sans utilisateur → aucun signal ; `user.registered` →
récence ; `payment.completed` → cible `winnerUserId`.

**Scoring** — `ingest` journalise event + upsert score + history + profil + `enrich` segments ;
onboarding sans signal → crée le profil ; `recalculateUser` **reproductible** ; ne lève jamais.

**Listener** — double gate (growth OFF / interests OFF → aucun calcul), ON+ON → extrait+ingère,
ne lève jamais.

## 3. Résultat

```
Test Suites: 5 passed, 5 total
Tests:       24 passed, 24 total
```
Non-régression G1.0 + G1.1 : **37 tests** verts (fichiers partagés modifiés = additifs).
Commande :
```bash
NODE_OPTIONS=--max-old-space-size=2560 npx jest src/modules/growth-interests
```

## 4. Typecheck

```bash
NODE_OPTIONS=--max-old-space-size=2560 node node_modules/typescript/bin/tsc --noEmit -p tsconfig.build.json
# → 0 erreur
```

## 5. Correspondance Phase 10

| Demandé | Couvert |
|---------|---------|
| Tests unitaires | decay, segments |
| Tests scoring | score |
| Tests décroissance | decay |
| Tests idempotence | score (`recalculateUser` reproductible) |
| Tests performance | listener async non attendu (cf. `10-Runbook`) |
| Tests Shadow | score/listener (aucune sortie externe) |
| Tests API | routes montées + protégées (smoke déploiement) |
| Tests Dashboard | agrégats (mocks) + smoke |

## 6. Limites

Les tests mockent `DataSource` : ils valident le **contrat** (écritures, gating, décroissance,
reproductibilité), pas la persistance réelle — couverte par la vérif d'observabilité en
pré-prod quand `growth.interests.enabled` = ON.
