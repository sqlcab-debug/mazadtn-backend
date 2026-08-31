# ADR-008 — Prompt Versioning
Accepté. Prompts centralisés/versionnés (PromptRegistry) avec règles anti-hallucination dans `system`. Chaque génération enregistre promptName+version (audit/rollback). Motif : reproductibilité, auditabilité, pas de prompts dispersés.
