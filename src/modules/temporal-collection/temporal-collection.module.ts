import { Module } from '@nestjs/common';
import { TemporalGrowthDataService } from './temporal-growth-data.service';
import { TemporalCollectionController } from './temporal-collection.controller';
import { TemporalCollectionCron } from './temporal-collection.cron';
import { TemporalEventsListener } from './temporal-events.listener';
import { TemporalDirtyRegistry } from './temporal-dirty.registry';
import { TemporalMetrics } from './alerting/temporal-metrics';
import { TemporalAlertService } from './alerting/temporal-alert.service';
import { GrowthFoundationsModule } from '../growth-foundations/growth-foundations.module';
import { SecurityModule } from '../security/security.module';

/**
 * TemporalCollectionModule — Phase 5 + 5C-PROD remediation. Historisation temporelle
 * (features à T) + outcomes (labels futurs, séparés) + ALERTING RUNTIME + observabilité.
 * Réutilise GrowthConfig (flags), event bus, RBAC, @nestjs/schedule, marketing-readiness (P1),
 * sanitizer (P1), et la logique d'alerte pure (P3). Additif, OFF/SHADOW par défaut, aucune
 * action métier, aucune dépense, aucun appel externe. Alerting fail-open (ne casse jamais la
 * collecte, qui ne casse jamais le métier).
 */
@Module({
  imports: [GrowthFoundationsModule, SecurityModule],
  controllers: [TemporalCollectionController],
  providers: [
    TemporalGrowthDataService, TemporalCollectionCron, TemporalEventsListener, TemporalDirtyRegistry,
    TemporalMetrics, TemporalAlertService,
  ],
  exports: [TemporalGrowthDataService, TemporalAlertService, TemporalMetrics],
})
export class TemporalCollectionModule {}
