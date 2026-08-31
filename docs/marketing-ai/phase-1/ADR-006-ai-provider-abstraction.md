# ADR-006 — AI Provider Abstraction
Accepté. Interface `AIProvider` (token `AI_PROVIDER`) + factory par ENV ; aucun domaine n'appelle un SDK IA. MockAIProvider par défaut (déterministe, 0 réseau). Provider réel = adapter futur, gated `growth.ai.externalCalls.enabled`. Motif : découplage, testabilité, sécurité (pas d'appel réel en CI).
