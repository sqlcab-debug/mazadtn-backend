import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Public } from '../security/decorators/public.decorator';
import { PlacementService } from './engine/placement.service';
import { PlacementTelemetryService } from './engine/placement-telemetry.service';
import type { SubjectContext } from '../growth-experiments/growth-experiments.constants';

/**
 * Placement Engine — API SHADOW des consommateurs (`/api/growth/placements`). PUBLIC.
 *
 * Le frontend demande « que dois-je afficher ici ? ». Personnalisé si un JWT valide est
 * présent, sinon contexte anonyme. Si la plateforme/la feature est OFF → `disabled=true`,
 * `items:[]` → AUCUN changement visuel. Jamais d'`userId` accepté depuis la requête.
 */
@Controller('growth/placements')
export class PlacementsUserController {
  constructor(
    private readonly placement: PlacementService,
    private readonly telemetry: PlacementTelemetryService,
    private readonly jwt: JwtService,
    @InjectDataSource() private readonly ds: DataSource,
  ) {}

  private async ctx(req: any, query: any): Promise<SubjectContext> {
    let userId: string | null = null;
    let email: string | null = null;
    let role: string | null = null;
    try {
      const m = String(req.headers?.authorization || '').match(/^Bearer\s+(.+)$/i);
      if (m) { const p: any = this.jwt.verify(m[1]); userId = p?.sub || p?.id || null; email = p?.email || null; role = p?.role || null; }
    } catch { userId = null; }
    let segments: string[] = [];
    if (userId) {
      try {
        const rows = await this.ds.query(
          `SELECT DISTINCT segment_key FROM mazadtn.growth_user_segments WHERE user_id=$1 AND segment_key LIKE 'interest.%' LIMIT 20`, [userId]);
        segments = (rows ?? []).map((r: any) => r.segment_key);
      } catch { segments = []; }
    }
    return {
      userId, email, role,
      anonId: query?.anonId ? String(query.anonId).slice(0, 100) : null,
      language: query?.language ?? null,
      device: query?.device ?? null,
      region: query?.region ?? null,
      country: query?.country ?? null,
      segments,
    };
  }

  @Get('homepage')
  @Public()
  async homepage(@Req() req: any, @Query() query: any) {
    return { scope: 'homepage', shadow: true, placements: await this.placement.resolveHomepage(await this.ctx(req, query)) };
  }

  @Get('category/:id')
  @Public()
  async category(@Param('id') id: string, @Req() req: any, @Query() query: any) {
    return this.placement.resolve('category.recommended', await this.ctx(req, query), { contextId: id });
  }

  @Get('sale/:id')
  @Public()
  async sale(@Param('id') id: string, @Req() req: any, @Query() query: any) {
    return this.placement.resolve('sale.related', await this.ctx(req, query), { contextId: id });
  }

  @Get('search')
  @Public()
  async search(@Req() req: any, @Query() query: any) {
    return this.placement.resolve('search.recommended', await this.ctx(req, query));
  }

  /** Télémétrie (impression/clic/scroll/visibilité). Gaté ; ignoré si placements OFF. */
  @Post('telemetry')
  @Public()
  async recordTelemetry(@Req() req: any, @Body() body: any, @Query() query: any) {
    const ctx = await this.ctx(req, query);
    const subjectKey = String(ctx.userId || ctx.anonId || 'anon');
    return this.telemetry.record(subjectKey, {
      placementKey: body?.placementKey,
      eventType: body?.eventType,
      variant: body?.variant,
      itemId: body?.itemId,
      position: body?.position,
      dwellMs: body?.dwellMs,
      latencyMs: body?.latencyMs,
    });
  }
}
