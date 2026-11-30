import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { AdminBadgesService } from './admin-badges.service';

/**
 * Pastilles de nouveautés — sidebar Admin. Réservé admin / super_admin.
 * - GET  /admin/badges         → tous les compteurs + totaux de groupe (1 requête agrégée)
 * - GET  /admin/badges/events  → ids d'événement non vus d'un menu (ordre d'affichage, paginé)
 * - POST /admin/badges/ack     → acquitte les ids AFFICHÉS (idempotent, vérifié côté serveur)
 * INERTE si ADMIN_BADGES_ENABLED=false (compteurs vides).
 */
@Controller('admin/badges')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class AdminBadgesController {
  constructor(private readonly badges: AdminBadgesService) {}

  private adminId(req: any): string {
    const u = req?.user || {};
    return String(u.sub || u.id || u.userId || '');
  }

  @Get()
  getCounts(@Req() req: any) {
    return this.badges.getCounts(this.adminId(req));
  }

  @Get('events')
  listEvents(
    @Req() req: any,
    @Query('menuKey') menuKey: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.badges.listEvents(
      this.adminId(req),
      String(menuKey || ''),
      limit ? parseInt(limit, 10) : 20,
      offset ? parseInt(offset, 10) : 0,
    );
  }

  @Post('ack')
  ack(@Req() req: any, @Body() body: { eventIds?: string[] }) {
    const eventIds = Array.isArray(body?.eventIds) ? body!.eventIds : [];
    return this.badges.ack(this.adminId(req), eventIds);
  }
}
