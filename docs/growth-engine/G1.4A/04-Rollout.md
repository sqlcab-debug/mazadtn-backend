# G1.4A — 04 · Rollout (Traffic Splitter)

> **Objet** : rollout progressif **déterministe** et **stable** — un utilisateur garde
> toujours la même variante.

## 1. Paliers de trafic (Phase 5)

`1 %`, `5 %`, `10 %`, `20 %`, `50 %`, `100 %` (canary → général). `traffic_percent` est
modifiable à chaud via `PATCH`.

## 2. Affectation déterministe

```
bucket = parseInt(sha1(expKey|subjectKey).slice(0,8), 16) % 10000   // 0..9999
inTraffic = bucket < traffic_percent * 100
```

- `subjectKey` = `userId` ou `anonId` ou `'anon'`.
- **Stable** : mêmes entrées → même bucket → même décision. Aucun `Math.random`, aucun état.
- Augmenter le trafic n'exclut jamais un sujet déjà inclus (les buckets bas restent inclus).

## 3. Sélection de variante (stable, pondérée)

```
point = sha1(expKey|subjectKey|'variant') % Σweights
→ parcours cumulatif des poids → variante
```

Un sujet obtient **toujours** la même variante pour une expérience donnée. Répartition
≈ proportionnelle aux poids (testé sur 4000 sujets ≈ 50/50).

## 4. Persistance (stabilité renforcée)

La première décision est **mémorisée** dans `growth_experiment_assignments` (unique par
`(experiment, subject)`). Les appels suivants réutilisent l'affectation — stable même si les
poids/trafic changent ensuite.

## 5. Canary → général

Séquence typique : `1 % → 5 % → 10 % → 20 % → 50 % → 100 %`, avec surveillance des guard
rails (cf. `05`) à chaque palier. En cas de dépassement → **rollback automatique**.

## 6. Déterminisme prouvé

`TrafficSplitterService` est **pur** et testé : même sujet → même variante (×3), trafic 0 %
→ 0, 100 % → tous, 10 % → ~10 %, poids 50/50 → ~50/50.
