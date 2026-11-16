# ADR-038 — Actions externes OFF en PREPROD

**Statut** : Accepté (Phase 5C remediation).

## Décision
En PREPROD, toute action externe pouvant coûter ou impacter un tiers reste **OFF** par flags (défauts) : AI/LLM externes, ML (enabled/training/inference/shadow), exécution externe de campagnes, auto-publish, auto-spend, optimisation automatique, decision autoExecution, envois email/SMS/push. Collecte temporelle OFF au déploiement (activée progressivement par Phase 5C).

## Conséquences
- **0 dépense** publicitaire, **0 appel externe**, **0 changement de campagne** garantis même en PREPROD.
- PREPROD sert à valider l'infrastructure et le collecteur temporel, jamais à déclencher des effets externes réels.
- Ces défauts sont identiques à PROD (aucune régression de posture).
