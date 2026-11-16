import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Req } from '@nestjs/common';
import { createHash } from 'crypto';
import { AnalyticsService } from './analytics.service';
import { AttributionService } from '../growth-engine/attribution/attribution.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { Public } from '../security/decorators/public.decorator';
import { PageviewDto, IdentityLinkDto } from './dto/pageview.dto';

@Controller('analytics')
export class AnalyticsController {
  constructor(
    private readonly analyticsService: AnalyticsService,
    // Phase 0.5 — capture attribution (gated, fail-open, aucun appel externe).
    private readonly attribution: AttributionService,
  ) {}

  /** Tracking de page vue — public, léger, aucune auth requise.
   * Contrat rétro-compatible : `{ page, visitorId }` reste valide ; les champs
   * UTM/session/referrer sont OPTIONNELS et additifs (Phase 0.5). */
  @Public()
  @Post('pageview')
  async trackPageView(
    @Body() body: PageviewDto,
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
    // Capture attribution first-party (inerte si growth.attribution.enabled=OFF).
    if (body?.visitorId) {
      const uaHash = userAgent
        ? createHash('sha256').update(userAgent).digest('hex').slice(0, 128)
        : null;
      await this.attribution.captureTouchpoint({
        visitorId: body.visitorId,
        sessionId: body.sessionId,
        landingUrl: body.landingUrl,
        referrer: body.referrer,
        utm: body.utm,
        gclid: body.gclid,
        fbclid: body.fbclid,
        userAgentHash: uaHash,
      });
    }
    return { ok: true };
  }

  /** Identity stitching — relie le visiteur anonyme au compte authentifié après login.
   * Bearer requis ; gated `growth.identityStitching.enabled` ; fail-open. */
  @Post('identity')
  @UseGuards(JwtAuthGuard)
  async linkIdentity(@Req() req: any, @Body() body: IdentityLinkDto) {
    if (body?.visitorId && req?.user?.sub) {
      await this.attribution.linkIdentity(
        body.visitorId,
        req.user.sub,
        body.linkSource || 'LOGIN',
        'functional',
      );
    }
    return { ok: true };
  }

  /** Statistiques — réservé aux admins */
  @Get('stats')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async getStats() {
    return this.analyticsService.getStats();
  }

  /** Visiteurs EN LIGNE (5 dernières minutes) — liste temps réel, réservé aux admins. */
  @Get('online-visitors')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async getOnlineVisitors() {
    return this.analyticsService.getOnlineVisitors();
  }

  /**
   * UTILISATEURS CONNECTÉS (comptes authentifiés actifs dans les 5 dernières
   * minutes) — liste temps réel avec nom/e-mail/rôle/localisation. Admins only.
   */
  @Get('online-users')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async getOnlineUsers() {
    return this.analyticsService.getOnlineUsers();
  }

  /**
   * Heartbeat de présence — toute requête authentifiée rafraîchit déjà
   * `users.last_seen_at` (PresenceInterceptor). Cet endpoint léger permet au
   * front de signaler un onglet ouvert même sans autre activité. Aucun @Public :
   * l'appel DOIT porter un JWT valide (sinon 401, présence non enregistrée).
   */
  @Post('heartbeat')
  @UseGuards(JwtAuthGuard)
  async heartbeat() {
    // La mise à jour est effectuée par le PresenceInterceptor global.
    return { ok: true };
  }

  /**
   * Factures COMMISSION MazadTN → vendeurs, agrégées PAR VENDEUR & PAR MOIS
   * (comptabilité). Source : financial_settlements LOCKED. HT / TVA / TTC.
   * Réservé aux admins.
   */
  @Get('admin/commission-invoices')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async getCommissionInvoices() {
    return this.analyticsService.getCommissionInvoices();
  }

  /**
   * PDF officiel de la facture de commission MazadTN → vendeur (vendeur × mois).
   * Numéro FC-AAAA-NNNNN idempotent. Réservé aux admins.
   */
  @Get('admin/commission-invoices/:sellerId/:year/:month/pdf')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async commissionInvoicePdf(
    @Param('sellerId') sellerId: string,
    @Param('year') year: string,
    @Param('month') month: string,
    @Res() res: Response,
  ) {
    const out = await this.analyticsService.buildCommissionInvoicePdf(sellerId, Number(year), Number(month));
    if (!out) {
      res.status(404).json({ message: 'Aucune facture pour cette période.' });
      return;
    }
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${out.filename}"`,
      'Content-Length': String(out.buffer.length),
    });
    res.end(out.buffer);
  }

  /**
   * Statistiques PUBLIQUES pour le site vitrine (chiffres réels, aucune donnée
   * fabriquée) : enchérisseurs inscrits, lots vendus, taux de vente.
   */
  @Public()
  @Get('public-stats')
  async getPublicStats() {
    return this.analyticsService.getPublicStats();
  }
}
