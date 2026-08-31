# ADR-024 — Évaluation temporelle (anti-leakage)

**Statut** : Accepté (Phase 4).

## Contexte
Un random split naïf sur des données d'enchères provoque une contamination temporelle et une fuite d'entité → métriques trompeuses.

## Décision
- **Snapshots temporels** aux instants de décision (J-7/J-3/J-1/H-3) : features AS-OF T, label = issue future autorisée.
- **Split temporel** train (ancien) < validation < test (récent), par entité entière (pas de lot à cheval sur deux splits).
- **Leakage guard** obligatoire avant toute construction : rejette features FUTURE/PII, features datées après T, labels non futurs.
- Tests anti-leakage explicites (feature future volontaire → FAIL).

## Conséquences
- Backtest honnête, non contaminé.
- Sur MazadTN : `NO_TEMPORAL_HISTORY` (compteurs cumulés) → snapshots AS-OF non reconstructibles → backtest réel NOT_RUN. Le pipeline est prouvé sur fixtures.
