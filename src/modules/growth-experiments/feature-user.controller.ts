import { Controller, Get, Param, Query, Req } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Public } from '../security/decorators/public.decorator';
import { FeatureDecisionService } from './engine/feature-decision.service';
import { SubjectContext } from './growth-experiments.constants';

/**
 * Feature decision — contrat HTTP des CONSOMMATEURS (`/api/growth/feature/:key`).
 * Répond « is feature enabled for this user? » sans exposer l'expérimentation. PUBLIC :
 * personnalisé si un JWT valide est présent, sinon contexte anonyme. Déterministe, gaté :
 * si la plateforme est OFF → toujours `{ enabled:false, variant:'control' }`. Aucun effet.
 *
 * NB : les modules backend consommeront plutôt `FeatureDecisionService` par injection.
 */
@Controller('growth/feature')
export class FeatureUserController {
  constructor(
    private readonly decision: FeatureDecisionService,
    private readonly jwt: JwtService,
  ) {}

  private ctx(req: any, query: any): SubjectContext {
    let userId: string | null = null;
    try {
      const m = String(req.headers?.authorization || '').match(/^Bearer\s+(.+)$/i);
      if (m) { const p: any = this.jwt.verify(m[1]); userId = p?.sub || p?.id || null; }
    } catch { userId = null; }
    return {
      userId,
      anonId: query?.anonId ? String(query.anonId).slice(0, 100) : null,
      country: query?.country ?? null,
      language: query?.language ?? null,
      device: query?.device ?? null,
      region: query?.region ?? null,
    };
  }

  @Get(':key')
  @Public()
  decide(@Param('key') key: string, @Req() req: any, @Query() query: any) {
    return this.decision.decide(key, this.ctx(req, query));
  }
}
