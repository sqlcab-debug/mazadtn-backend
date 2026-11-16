import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppSetting } from '../settings/entities/app-setting.entity';
import { User } from '../users/entities/user.entity';
import { EmailController } from './email.controller';
import { EmailService } from './email.service';

@Module({
  // PHASE 7 : User ajouté pour résoudre la langue persistée du destinataire
  // (users.language_code) au point d'envoi — lecture seule, aucune écriture.
  imports: [TypeOrmModule.forFeature([AppSetting, User])],
  controllers: [EmailController],
  providers: [EmailService],
  exports: [EmailService],
})
export class EmailModule {}
