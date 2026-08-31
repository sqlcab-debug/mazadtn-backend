# ADR-027 — ML en SHADOW uniquement

**Statut** : Accepté (Phase 4).

## Décision
Un éventuel modèle candidat ne peut fonctionner qu'en **SHADOW** : il calcule une prédiction comparée au Rule Engine mais ne **décide rien** et ne déclenche **aucune** action métier. Le Rule Engine reste la recommandation de production.
- Flags `growth.ml.*` tous OFF par défaut (enabled/shadow/training/inference).
- Entraînement **offline** uniquement (jamais dans une requête HTTP), gated.
- Inférence gated, shadow only.
- Divergence Rule vs ML stockée (`growth_ml_shadow_prediction`) mais ne favorise jamais automatiquement le ML.

## Conséquences
- Aucune activation ML en production dans ce gate, même si un modèle est meilleur offline (§119).
- Aucun bouton d'activation production dans l'UI (§74).
- Séparation stricte `model probability` ≠ `Decision Confidence` (§45).
