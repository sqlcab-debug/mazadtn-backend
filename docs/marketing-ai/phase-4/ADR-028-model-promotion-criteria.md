# ADR-028 — Critères de promotion d'un modèle

**Statut** : Accepté (Phase 4).

## Décision
Un modèle ne peut passer au statut `SHADOW` (jamais production dans ce gate) que si TOUS les critères sont réunis :
1. **Data readiness** = READY (seuils `DATA_MINIMUMS` atteints, `NO_TEMPORAL_HISTORY` levé).
2. **Aucune fuite** (leakage guard vert) sur un split **temporel** valide.
3. **Bat la baseline** Rule Engine sur la métrique primaire définie AVANT (Precision@K, gain ≥ **+0.05**) — pas de cherry-picking (§41).
4. **Reproductibilité** : entraînement déterministe (seed/config figés) + `datasetFingerprint` + métriques persistées (`growth_ml_model`).
5. **Calibration** raisonnable (Brier) si des probabilités sont exposées.
6. **Modèle simple** (régression logistique / arbre) — pas de deep learning injustifié.

Si l'un manque → **KEEP_RULE_ENGINE** (le ML peut perdre, résultat valide, §43).

## Conséquences
- Décision de promotion traçable et déterministe.
- La promotion « SHADOW » ne vaut jamais activation production (ADR-027).
