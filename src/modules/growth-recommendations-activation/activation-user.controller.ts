import { Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Public } from '../security/decorators/public.decorator';
import { RecommendationHomepageShadowService } from './homepage-shadow.service';
import { FeedbackService } from './feedback.service';
import { RecoScope } from '../growth-recommendations/growth-recommendations.constants';

/**
 * Activation — API « publique » shadow (`/api/growth/recommendations`).
 * - homepage-shadow : PUBLIC ; personnalisé si un JWT valide est présent, sinon fallback
 *   anonyme. N'impose AUCUN affichage (le frontend public n'est pas modifié).
 * - feedback : squelette gaté, sanitizé, sans PII.
 */
@Controller('growth/recommendations')
export class ActivationUserController {
  constructor(
    private readonly homepage: RecommendationHomepageShadowService,
    private readonly feedback: FeedbackService,
    private readonly jwt: JwtService,
  ) {}

  /** Décodage best-effort du bearer token (endpoint public) → userId ou null. */
  private optionalUserId(req: any): string | null {
    try {
      const auth = String(req.headers?.authorization || '');
      const m = auth.match(/^Bearer\s+(.+)$/i);
      if (!m) return null;
      const payload: any = this.jwt.verify(m[1]);
      return payload?.sub || payload?.id || null;
    } catch {
      return null;
    }
  }

  @Get('homepage-shadow')
  @Public()
  homepageShadow(@Req() req: any, @Query('scope') scope?: string) {
    const s = scope === 'sales' ? RecoScope.SALES : RecoScope.LOTS;
    return this.homepage.forUser(this.optionalUserId(req), s);
  }

  @Post('feedback')
  @Public()
  submitFeedback(@Req() req: any, @Body() body: any) {
    return this.feedback.record(this.optionalUserId(req), {
      feedbackType: body?.feedbackType,
      lotId: body?.lotId,
      saleId: body?.saleId,
      exposureId: body?.exposureId,
      context: body?.context,
    });
  }
}
