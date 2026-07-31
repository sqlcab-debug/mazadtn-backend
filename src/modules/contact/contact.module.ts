import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { ContactController } from './contact.controller';

/**
 * Module Contact — endpoints publics de contact (demande vendeur, etc.).
 * S'appuie sur EmailService (envoi à l'équipe).
 */
@Module({
  imports: [EmailModule],
  controllers: [ContactController],
})
export class ContactModule {}
