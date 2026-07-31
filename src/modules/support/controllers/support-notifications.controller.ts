import { Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { SupportNotificationsService } from '../support-notifications.service';

/**
 * F1.3 multi-espaces — Notifications internes de support (RG-050).
 * Tout utilisateur authentifié consulte/marque SES propres notifications.
 */
@Controller('support/notifications')
@UseGuards(JwtAuthGuard)
export class SupportNotificationsController {
  constructor(private readonly notifications: SupportNotificationsService) {}

  @Get()
  list(@Req() req: any, @Query('unread') unread?: string) {
    const uid = req.user?.sub || req.user?.id;
    return this.notifications.listForUser(uid, unread === 'true' || unread === '1');
  }

  @Patch(':id/read')
  markRead(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    const uid = req.user?.sub || req.user?.id;
    return this.notifications.markRead(uid, id);
  }

  @Post('read-all')
  markAllRead(@Req() req: any) {
    const uid = req.user?.sub || req.user?.id;
    return this.notifications.markAllRead(uid);
  }
}
