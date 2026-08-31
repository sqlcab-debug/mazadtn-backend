# ADR-023 — ML Readiness AVANT le ML

**Statut** : Accepté (Phase 4).

## Contexte
GATE 6 pourrait être interprété comme « ajouter du ML ». Sur une plateforme au volume modeste, un ML prématuré est nuisible (surapprentissage, faux signaux, fausse confiance).

## Décision
On mesure d'abord la **ML readiness** (données suffisantes, fiables, sans fuite) via un audit reproductible et déterministe (`MLReadinessService` + `computeMLReadiness`) AVANT tout entraînement. Deux verdicts SÉPARÉS : Engineering vs Production Data (§117). Seuils `DATA_MINIMUMS` justifiés (ADR interne), jamais abaissés pour forcer PASS.

## Conséquences
- `NOT_READY` est un résultat valide et attendu (§14) — pas un échec de gate.
- Aucune donnée synthétique/duplication pour « déclarer prêt » (§118).
- Le plan de collecte (`09`) chiffre les manques.
