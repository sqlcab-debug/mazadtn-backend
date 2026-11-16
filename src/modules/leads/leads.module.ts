import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/entities/user.entity';
import { CrmModule } from '../crm/crm.module';
import { EmailModule } from '../email/email.module';
import { LeadImportService } from './lead-import.service';
import { LeadImportController } from './lead-import.controller';
import { FacebookLeadService } from './facebook-lead.service';
import { FacebookWebhookController } from './facebook-webhook.controller';
import { ActivationReminderService } from './activation-reminder.service';

/**
 * Leads — import de prospects externes (ex. Facebook Lead Ads) → provisionne un
 * compte en attente d'activation + enrôle dans le CRM. 100 % ADDITIF, gaté par
 * LEAD_IMPORT_ENABLED (défaut OFF). Réutilise CrmService (enrôlement) + EmailService
 * (invitation). N'importe aucun module métier (enchères/paiements/publication).
 */
@Module({
  imports: [TypeOrmModule.forFeature([User]), CrmModule, EmailModule],
  controllers: [LeadImportController, FacebookWebhookController],
  providers: [LeadImportService, FacebookLeadService, ActivationReminderService],
  exports: [LeadImportService],
})
export class LeadsModule {}
