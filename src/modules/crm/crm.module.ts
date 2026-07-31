import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CrmClientProfile } from './entities/crm-client-profile.entity';
import { CrmNote } from './entities/crm-note.entity';
import { CrmRelance } from './entities/crm-relance.entity';
import { CrmService } from './crm.service';
import { CrmScoringService } from './services/crm-scoring.service';
import { CrmConfigService } from './services/crm-config.service';
import { CrmBrevoService } from './services/crm-brevo.service';
import { CrmEnabledGuard } from './guards/crm-enabled.guard';
import { CrmAdminController } from './crm-admin.controller';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module';
import { SettingsModule } from '../settings/settings.module';

/**
 * CRM Admin MVP — module ISOLÉ et 100 % ADDITIF.
 *
 * - 1 seule table propre : `crm_client_profiles` (aucune FK vers le métier).
 * - Lecture seule des tables métier (scoring) via le DataSource partagé.
 * - Gated par CRM_ENABLED (404 si OFF). Aucune automatisation tant que
 *   CRM_AUTOMATION_ENABLED=false. N'importe aucun module métier (enchères,
 *   paiements, publication, huissier, superviseur, vendeur).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([CrmClientProfile, CrmNote, CrmRelance]),
    ActivityLogsModule,
    SettingsModule,
  ],
  controllers: [CrmAdminController],
  providers: [CrmService, CrmScoringService, CrmConfigService, CrmBrevoService, CrmEnabledGuard],
  exports: [CrmService],
})
export class CrmModule {}
