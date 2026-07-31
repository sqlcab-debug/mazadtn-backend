import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SupportTicket } from './entities/support-ticket.entity';
import { SupportTicketMessage } from './entities/support-ticket-message.entity';
import { SupportTicketAssignment } from './entities/support-ticket-assignment.entity';
import { SupportNotification } from './entities/support-notification.entity';
import { SupportAttachment } from './entities/support-attachment.entity';
import { SupportSla } from './entities/support-sla.entity';
import { SupportService } from './support.service';
import { SupportVisibilityService } from './support-visibility.service';
import { SupportNotificationsService } from './support-notifications.service';
import { SupportAttachmentsService } from './support-attachments.service';
import { SupportSlaService } from './support-sla.service';
import { SupportContextService } from './support-context.service';
import { SupportRequesterController } from './controllers/support-requester.controller';
import { SupportAdminController } from './controllers/support-admin.controller';
import { SupportNotificationsController } from './controllers/support-notifications.controller';
import { SupportPremiumController } from './controllers/support-premium.controller';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module';
import { EmailModule } from '../email/email.module';
import { SmsModule } from '../sms/sms.module';

/**
 * F1.3 + F1.4a — Module Support / Centre de Communication.
 *
 * 100 % ADDITIF. F1.4a ajoute : pièces jointes S3 (support_attachments), SLA
 * (support_sla + champs due/first_response/breached), réponse officielle huissier,
 * contexte métier (lecture seule). N'importe ni ne modifie aucun module métier.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      SupportTicket,
      SupportTicketMessage,
      SupportTicketAssignment,
      SupportNotification,
      SupportAttachment,
      SupportSla,
    ]),
    ActivityLogsModule,
    EmailModule,
    SmsModule,
  ],
  controllers: [
    SupportRequesterController,
    SupportAdminController,
    SupportNotificationsController,
    SupportPremiumController,
  ],
  providers: [
    SupportService,
    SupportVisibilityService,
    SupportNotificationsService,
    SupportAttachmentsService,
    SupportSlaService,
    SupportContextService,
  ],
  exports: [SupportService],
})
export class SupportModule {}
