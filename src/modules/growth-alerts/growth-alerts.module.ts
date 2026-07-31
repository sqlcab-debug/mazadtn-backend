import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { SecurityModule } from '../security/security.module';
import { GrowthFoundationsModule } from '../growth-foundations/growth-foundations.module';
import { GrowthEngineModule } from '../growth-engine/growth-engine.module';
import { AlertRuleEngineService } from './engine/alert-rule-engine.service';
import { FrequencyCappingService } from './engine/frequency-capping.service';
import { AlertSchedulerService } from './engine/alert-scheduler.service';
import { AlertConsentService } from './engine/alert-consent.service';
import { AlertMatchService } from './engine/alert-match.service';
import { AlertsShadowListener } from './listener/alerts-shadow.listener';
import { AlertsRulesService } from './alerts-rules.service';
import { AlertsDashboardService } from './dashboard/alerts-dashboard.service';
import { AlertsUserController } from './alerts-user.controller';
import { AlertsAdminController } from './alerts-admin.controller';

/**
 * GrowthAlertsModule — Smart Alerts Engine (Sprint G1.1).
 *
 * Premier CONSOMMATEUR métier du Growth Engine, mais 100 % PASSIF (SHADOW) :
 * calcule qui/pourquoi/quand/quel canal/quelle priorité SANS envoyer le moindre
 * message. 100 % ADDITIF, gaté `growth.enabled` + `growth.alerts.enabled` (OFF par
 * défaut), monitor-only, aucun appel externe. Le métier n'importe RIEN d'ici : le
 * moteur s'abonne au bus neutre `growth.domain-event` (2ᵉ écouteur après G1.0).
 * Réutilise ConsentService (G0.3) + GrowthConfigService (G0.2). Persistance
 * growth_alert_* (raw SQL, aucune FK dure). Sécurité : ADMIN/SUPER_ADMIN + MFA + audit.
 */
@Module({
  imports: [ConfigModule, GrowthFoundationsModule, GrowthEngineModule, SecurityModule],
  controllers: [AlertsUserController, AlertsAdminController],
  providers: [
    AlertRuleEngineService,
    FrequencyCappingService,
    AlertSchedulerService,
    AlertConsentService,
    AlertMatchService,
    AlertsShadowListener,
    AlertsRulesService,
    AlertsDashboardService,
  ],
})
export class GrowthAlertsModule {}
