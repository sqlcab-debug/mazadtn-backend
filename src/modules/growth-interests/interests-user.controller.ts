import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { InterestsDashboardService } from './dashboard/interests-dashboard.service';

/**
 * Interest Graph — API utilisateur (`/api/me/interests`).
 * Lecture SEULE de SON propre profil d'intérêt (shadow). Aucune nouvelle UI imposée :
 * simple exposition du profil pour les futurs modules / le compte utilisateur.
 */
@Controller('me/interests')
@UseGuards(JwtAuthGuard)
export class InterestsUserController {
  constructor(private readonly dashboard: InterestsDashboardService) {}

  @Get()
  me(@Req() req: any) {
    const userId = req.user?.sub || req.user?.id;
    return this.dashboard.userProfile(userId);
  }
}
