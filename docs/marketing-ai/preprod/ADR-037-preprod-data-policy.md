# ADR-037 — Politique de données PREPROD

**Statut** : Accepté (Phase 5C remediation).

## Décision
PREPROD n'utilise **jamais** de copie brute de données PROD. Sources autorisées : fixtures contrôlées, dataset anonymisé (pipeline `anonymize-nonprod.js`, fail-closed), ou synthétique réaliste. Après import anonymisé : email/tél fictifs, noms/adresses masqués, tokens/RIB/secrets de paiement supprimés/neutralisés, **sinks d'envoi (email/SMS/push) OFF** (sauf sink de test isolé).

## Conséquences
- Aucun contact client réel depuis PREPROD (§36).
- Base `mazadtn_preprod` séparée, secrets séparés → aucune fuite PROD.
- Dataset ≥ 60 lots pour représentativité temporelle, sans prétendre refléter PROD statistiquement.
