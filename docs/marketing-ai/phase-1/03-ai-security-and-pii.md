# 03 — AI Security & PII
- **Barrière PII centrale** : `ai-input-sanitizer.ts` — allowlist stricte (`buildSafeLotContext`), `scrubText` masque email/téléphone/IP/IBAN/URL + retire HTML + borne les tailles. `SafeLotMarketingContext` ne contient QUE des faits produit + agrégats non nominatifs. Aucun email/téléphone/adresse/userId/visitorId/paiement/RIB/token n'atteint l'IA.
- **Prompt injection** : la description du lot est traitée comme DONNÉE (jamais concaténée dans un rôle système ; le mock ne l'exécute pas). Testé (texte « ignore previous instructions » conservé comme donnée, aucune action).
- **RBAC** : endpoints admin (`@Roles(ADMIN, SUPER_ADMIN)` + JwtAuthGuard + RolesGuard). Testé : buyer → 403.
- **Secrets** : clé provider via env/secret manager uniquement (jamais DB/frontend/log/commit). Aucun secret en Phase 1 (mock).
- **Fail-safe** : IA en panne → statut FAILED, jamais de blocage métier. Flags OFF par défaut.
