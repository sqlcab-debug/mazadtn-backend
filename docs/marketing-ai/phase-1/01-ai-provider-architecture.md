# 01 — AI Provider Architecture
Module `src/modules/ai-provider` (NEW, justifié : aucun LLM auparavant).
- `AIProvider` interface (token `AI_PROVIDER`) : `generateStructured(req)`, `healthCheck()`. Aucun domaine n'importe un SDK IA.
- `MockAiProvider` : déterministe, sans réseau, coût 0. Génère des sorties structurées valides à partir des SEULS faits du contexte (anti-hallucination). Multilingue fr/ar/en.
- `AiProviderModule` : factory `selectProvider` via ENV `GROWTH_AI_PROVIDER` (défaut `mock`). Provider réel non implémenté en Phase 1 → repli MOCK (jamais d'appel réseau). Extensible (adapter openai/anthropic ultérieur, gated `growth.ai.externalCalls.enabled`).
- Timeout/retry/rate-limit : le mock est synchrone (latence 1 ms) ; un adapter réel devra porter timeout+retry ; rate-limit assuré par `ProxyThrottlerGuard` global + flags.
