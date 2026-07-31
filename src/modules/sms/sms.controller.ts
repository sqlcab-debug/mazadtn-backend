import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { SmsService } from './sms.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';

@Controller('sms')
export class SmsController {
  constructor(private readonly smsService: SmsService) {}

  /** Test d'envoi SMS — réservé aux admins */
  @Post('test')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async sendTest(@Body() body: { phone: string }) {
    const phone = (body?.phone || '').trim();
    if (!phone) {
      return { success: false, error: 'Numéro de téléphone requis' };
    }
    const message = `Test MazadTN — SMS de vérification. Votre plateforme fonctionne correctement ! Code test : 123456`;
    return this.smsService.send(phone, message);
  }
}
