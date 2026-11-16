import { Module } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';
import { AnalyticsController } from './analytics.controller';
import { GrowthEngineModule } from '../growth-engine/growth-engine.module';

@Module({
  // Phase 0.5 : réutilise AttributionService (exporté par GrowthEngineModule) pour la
  // capture UTM/session/identity depuis /analytics/pageview. Aucun couplage inverse.
  imports: [GrowthEngineModule],
  controllers: [AnalyticsController],
  providers: [AnalyticsService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
