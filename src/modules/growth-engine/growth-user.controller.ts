import { Body, Controller, Get, Header, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Public } from '../security/decorators/public.decorator';
import { ConsentService } from './consent/consent.service';
import { TrackingService } from './tracking/tracking.service';
import { ProductFeedService } from './product-feed/product-feed.service';
import { GrowthGovernanceService } from './governance/growth-governance.service';
import { SetConsentDto, TrackDto } from './dto/growth-engine.dto';

/**
 * Endpoints Growth exposés à l'utilisateur / au public.
 * - Consentement : authentifié (l'utilisateur gère SON consentement).
 * - Tracking : public (best-effort, shadow, aucun appel externe).
 * - Product feed XML : public mais vide si le feed est désactivé.
 */
@Controller('growth')
export class GrowthUserController {
  constructor(
    private readonly consent: ConsentService,
    private readonly tracking: TrackingService,
    private readonly feed: ProductFeedService,
    private readonly governance: GrowthGovernanceService,
  ) {}

  private ip(req: any): string | null {
    return req.ip || req.headers?.['x-forwarded-for'] || null;
  }

  @Get('consent/me')
  @UseGuards(JwtAuthGuard)
  getMyConsent(@Req() req: any) {
    return this.consent.getForUser(req.user?.sub || req.user?.id);
  }

  @Post('consent/me')
  @UseGuards(JwtAuthGuard)
  async setMyConsent(@Body() dto: SetConsentDto, @Req() req: any) {
    const userId = req.user?.sub || req.user?.id;
    const result = await this.consent.setForUser(userId, dto, {
      source: 'user',
      ip: this.ip(req),
      ua: req.headers?.['user-agent'] ?? null,
    });
    await this.governance.record('consent_set', { sub: userId, role: req.user?.role, ip: this.ip(req) }, userId, { channels: Object.keys(dto) });
    return result;
  }

  @Post('track')
  @Public()
  track(@Body() dto: TrackDto) {
    return this.tracking.track({
      eventType: dto.eventType,
      destination: dto.destination,
      userId: dto.userId ?? null,
      payload: dto.payload,
    });
  }

  @Get('product-feed.xml')
  @Public()
  @Header('Content-Type', 'application/xml; charset=utf-8')
  feedXml() {
    return this.feed.getXml();
  }
}
