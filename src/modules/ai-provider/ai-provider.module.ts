import { Logger, Module } from '@nestjs/common';
import { AI_PROVIDER, AIProvider } from './ai-provider.types';
import { MockAiProvider } from './mock-ai-provider';

/**
 * AIProviderModule — abstraction IA provider-agnostic (Phase 1).
 *
 * Sélection du provider par ENV `GROWTH_AI_PROVIDER` (défaut `mock`). Un provider RÉEL
 * n'est utilisé QUE s'il est implémenté ET qu'une clé est présente ET que les appels
 * externes sont autorisés (flag runtime). Par sécurité (fail-safe) : repli sur MOCK.
 * Aucun domaine métier n'importe un SDK IA : tout passe par le token AI_PROVIDER.
 */
function selectProvider(mock: MockAiProvider): AIProvider {
  const logger = new Logger('AIProviderFactory');
  const choice = (process.env.GROWTH_AI_PROVIDER || 'mock').toLowerCase();
  if (choice === 'mock') return mock;
  // Aucun provider réel n'est implémenté en Phase 1 → repli MOCK (jamais d'appel réseau).
  logger.warn(
    `GROWTH_AI_PROVIDER='${choice}' non implémenté en Phase 1 → repli MockAIProvider (aucun appel externe).`,
  );
  return mock;
}

@Module({
  providers: [
    MockAiProvider,
    { provide: AI_PROVIDER, useFactory: selectProvider, inject: [MockAiProvider] },
  ],
  exports: [AI_PROVIDER],
})
export class AiProviderModule {}
