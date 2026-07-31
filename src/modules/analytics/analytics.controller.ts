import {
  Body,
  Controller,
  Get,
  Headers,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AnalyticsService } from './analytics.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { Public } from '../security/decorators/public.decorator';

@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  /** Tracking de page vue — public, léger, aucune auth requise */
  @Public()
  @Post('pageview')
  async trackPageView(
    @Body() body: { page?: string; visitorId?: string },
    @Headers('user-agent') userAgent: string,
    @Headers('x-forwarded-for') xff: string,
    @Headers('x-real-ip') realIp: string,
  ) {
    // Derrière l'ALB : l'IP client réelle est la 1re valeur de X-Forwarded-For
    // (fallback x-real-ip). Sert uniquement à dériver pays/ville ; jamais stockée.
    await this.analyticsService.trackPageView(
      body?.page || '/',
      userAgent || '',
      body?.visitorId || undefined,
      xff || realIp || undefined,
    );
    return { ok: true };
  }

  /** Statistiques — réservé aux admins */
  @Get('stats')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async getStats() {
    return this.analyticsService.getStats();
  }
}
