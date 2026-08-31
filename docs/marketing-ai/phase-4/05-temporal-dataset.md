# Phase 4 — 05 · Temporal Dataset

Code : `temporal-snapshot.ts`, `temporal-split.ts`, `dataset-builder.ts` (+ specs).

## Snapshot temporel (§9)
Instants de décision standard : **J-7, J-3, J-1, H-3** (`DECISION_OFFSETS_MS`). `buildSnapshot()` :
- ne recopie QUE les features usables (registre) ;
- estampille chaque feature à `decisionInstant` (`featureAsOfMs = T`, AS-OF T par construction) ;
- calcule le label depuis l'issue future uniquement.

## Split temporel (§10) — jamais random naïf
`temporalSplit()` :
1. instant représentatif par entité = MIN(decisionInstant) ;
2. tri des entités par temps ; découpe quantile 60/20/20 ;
3. garantit `max(train) ≤ min(val) ≤ … ≤ min(test)`.

## Entity leakage (§11)
Chaque entité (lotId) est assignée ENTIÈREMENT à un seul split → un même événement/snapshot dérivé ne contamine pas train et test. `splitIsTemporallyOrdered()` vérifie l'ordre + `entityLeakage === false`. Tests : aucune entité partagée train/test.

## Dataset déterministe + fingerprint (§35/§36)
`buildDataset()` : encode les features en vecteur (ordre = FeatureSet), ordre de lignes stable, rejette toute fuite. `computeFingerprint()` = sha256 canonique **indépendant de l'ordre d'insertion**. Tests : mêmes snapshots → même hash ; ordre inversé → même hash ; +1 ligne → hash différent.

## Contrainte de production (honnête)
Les compteurs `view_count`/`bid_count` sont **cumulés sans série temporelle** → l'AS-OF passé n'est pas reconstructible depuis la prod actuelle → `NO_TEMPORAL_HISTORY`. Le pipeline temporel est donc prouvé sur **fixtures** (`test-fixtures.ts`), jamais présenté comme « données prod prêtes » (§97/§118).
