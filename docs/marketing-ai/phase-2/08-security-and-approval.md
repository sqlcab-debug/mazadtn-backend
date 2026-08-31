# 08 — Security & Approval
- **RBAC** : endpoints `@Roles(ADMIN, SUPER_ADMIN)` + JwtAuthGuard + RolesGuard (testé buyer→403).
- **Séparation** : content approval (Phase 1) ≠ campaign approval ≠ execution authorization. APPROVE campagne ≠ publication.
- **Kill-switch externe** : publish réel exige globalExternalCalls + adapter + externalExecution + admin + MFA + budget guard — **au moins une condition forcée OFF en Phase 2** (externalExecution). `publish()` = fail-closed (Forbidden EXTERNAL_EXECUTION_DISABLED).
- **Budget renforcé** : au-delà du seuil → approbation renforcée (MFA) ; MFA valide le workflow interne, jamais une dépense externe en Phase 2.
- **Consent** : préparation de campagne sans tracking individuel ; GA4/Meta jamais réactivés contre le consentement (Phase 0.5).
- **Audience** : critères sensibles (religion/santé/politique/ethnie) rejetés ; aucune audience externe uploadée.
- **Audit** : `growth_campaign_plan_audit` + events `campaign.*` (sans PII).
