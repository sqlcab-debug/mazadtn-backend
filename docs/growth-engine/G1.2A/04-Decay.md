# G1.2A — 04 · Decay (décroissance temporelle)

> **Objet** : aucun profil ne reste figé — un intérêt ancien **perd progressivement son
> poids**. Déterministe et configurable.

## 1. Modèle demi-vie

`facteur(ageJours) = 0.5 ^ (ageJours / halfLifeDays)`

- À `halfLifeDays` (défaut **180 j**), le poids d'un signal est divisé par 2.
- À `2 × halfLifeDays`, divisé par 4. Etc.
- Un intérêt vieux de 12 mois (≈ 365 j) conserve `0.5^(365/180) ≈ 24 %` de son poids.

`halfLifeDays` = paramètre configurable (`growth_interest_weights` clé `decay.halfLifeDays`).

## 2. Deux applications

1. **Incrémentale** (à chaque signal) : `score' = décroissance(score, Δt) + w·c`
   → le score « vit » à chaque nouvel événement.
2. **Balayage automatique** (`InterestsCron.decaySweep`, quotidien 03:20 UTC) : applique la
   décroissance aux scores anciens (`last_event_at` > 1 jour) même **sans** nouvel événement,
   pour qu'un profil inactif décroisse aussi. **Gaté** (`growth.enabled` + `growth.interests.enabled`),
   borné (5000 scores/run), en arrière-plan, ne lève jamais.

## 3. Normalisation bornée

`score_0_100 = 100·(1 − e^(−score/K))`, `K = score.saturationK` (défaut 50). Garantit une
échelle **0→100** stable, monotone, insensible aux valeurs extrêmes.

## 4. Profils obsolètes

Un profil non recalculé depuis `PROFILE_STALE_DAYS` (30 j) est marqué **obsolète** (visible
au dashboard `stale`). Le niveau d'activité passe à `low`/`dormant` selon la récence.

## 5. Propriétés

- **Déterministe** → scores reproductibles (cf. `03-Scoring.md`).
- **Pur** (`InterestDecayService`, aucune I/O) → testé unitairement.
- **Configurable** → demi-vie et saturation modifiables sans redéploiement.
- **Sans effet de bord** → le sweep n'écrit que `growth_interest_scores` + audit.
