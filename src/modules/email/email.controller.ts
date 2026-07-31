import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { EmailService } from './email.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';

@Controller('email')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class EmailController {
  constructor(private readonly emailService: EmailService) {}

  @Get('status')
  async getStatus() {
    return this.emailService.getSmtpStatus();
  }

  @Post('test')
  async testConnection() {
    return this.emailService.testConnection();
  }

  @Post('test-alerts')
  async testAlertsConnection() {
    return this.emailService.testAlertsConnection();
  }

  @Post('test-noreply')
  async testNoReplyConnection() {
    return this.emailService.testNoReplyConnection();
  }

  @Post('send-outbid')
  async sendOutbid(@Body() body: any) {
    return this.emailService.sendOutbidNotification({
      buyerEmail: body.buyerEmail,
      buyerName: body.buyerName || '',
      lotTitle: body.lotTitle,
      lotId: body.lotId,
      currentPrice: Number(body.currentPrice || 0),
      outbidBy: body.outbidBy || '',
    });
  }

  @Post('send-alert')
  async sendAlert(@Body() body: any) {
    return this.emailService.sendAlertNotification({
      buyerEmail: body.buyerEmail,
      buyerName: body.buyerName || '',
      alertKeyword: body.alertKeyword || '',
      lotTitle: body.lotTitle,
      lotId: body.lotId,
      price: Number(body.price || 0),
    });
  }

  @Post('send')
  async send(@Body() body: any) {
    return this.emailService.send({
      to: body.to,
      subject: body.subject,
      html: body.html,
      text: body.text,
    });
  }
}
