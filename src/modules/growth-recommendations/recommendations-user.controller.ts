import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RecommendationService } from './engine/recommendation.service';
import { RecoScope } from './growth-recommendations.constants';

/**
 * Recommendation Core — API utilisateur (`/api/me/recommendations`).
 * Répond « quels sont les meilleurs objets pour cet utilisateur ? » — SHADOW, en cache,
 * sans aucune UI imposée. Ne déclenche aucune notification, aucun appel externe.
 */
@Controller('me/recommendations')
@UseGuards(JwtAuthGuard)
export class RecommendationsUserController {
  constructor(private readonly reco: RecommendationService) {}

  private uid(req: any): string {
    return req.user?.sub || req.user?.id;
  }

  @Get()
  all(@Req() req: any) {
    return this.reco.recommend(this.uid(req), RecoScope.LOTS);
  }

  @Get('lots')
  lots(@Req() req: any) {
    return this.reco.recommend(this.uid(req), RecoScope.LOTS);
  }

  @Get('sales')
  sales(@Req() req: any) {
    return this.reco.recommend(this.uid(req), RecoScope.SALES);
  }
}
