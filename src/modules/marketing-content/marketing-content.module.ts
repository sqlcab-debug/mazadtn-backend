import { Module } from '@nestjs/common';
import { MarketingContentService } from './marketing-content.service';
import { MarketingContentController } from './marketing-content.controller';
import { AiProviderModule } from '../ai-provider/ai-provider.module';
import { GrowthFoundationsModule } from '../growth-foundations/growth-foundations.module';
import { SecurityModule } from '../security/security.module';

/**
 * MarketingContentModule — Phase 1 AI Marketing Assistant.
 * Réutilise AIProviderModule (abstraction), GrowthConfigService (flags), et le RBAC
 * (SecurityModule). Additif, gated OFF par défaut, aucune publication, aucun coût réel.
 */
@Module({
  imports: [AiProviderModule, GrowthFoundationsModule, SecurityModule],
  controllers: [MarketingContentController],
  providers: [MarketingContentService],
  exports: [MarketingContentService],
})
export class MarketingContentModule {}
