# ADR-035 — Managed PREPROD requis (et sûreté NODE_ENV=preprod)

**Statut** : Accepté (Phase 5C remediation).

## Contexte
Phase 5C exige un PREPROD **managé** + soak réel. Aucun n'existait ; le local éphémère est refusé comme substitut.

## Décision
1. Créer un PREPROD **managé** (RDS + ECS + ALB + observabilité) via le root Terraform existant paramétré par `environment=preprod`, état isolé.
2. Introduire proprement l'environnement applicatif **`preprod`** avec la **même posture de sécurité que PROD** : `isProduction()` inclut `preprod` (JWT/MFA/IP/signatures durcis, fail-closed) ; `synchronize=false` ; TLS RDS activé.

## Conséquences
- PREPROD n'est jamais plus faible que PROD (§23) ; test `preprod-env-safety.spec` verrouille le contrat.
- Comportement PROD **inchangé** (prod reste durci ; dev/test restent relâchés).
- Tant que le PREPROD n'est pas appliqué, Phase 5C reste bloquée.
