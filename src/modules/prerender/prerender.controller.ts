import { Controller, Get, Param, Header, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../security/decorators/public.decorator';
import { PrerenderService, PrerenderResult } from './prerender.service';

/**
 * HTML prerendu pour les robots (Google, Bing, réseaux sociaux). Routes sous le
 * préfixe global → /api/prerender/*. Les requêtes y sont dirigées par une
 * CloudFront Function (viewer-request) qui détecte les user-agents de robots
 * sur /lot/<id>, /catalogue et /vente/<id> ; les vrais navigateurs reçoivent le
 * SPA normalement.
 *
 * Un contenu inexistant ou non public → HTTP 404 + robots noindex (pas de
 * soft-404 indexable).
 */
@Controller('prerender')
export class PrerenderController {
  constructor(private readonly prerender: PrerenderService) {}

  private send(res: Response, r: PrerenderResult): string {
    res.setHeader(
      'Cache-Control',
      r.found ? 'public, max-age=600' : 'no-store',
    );
    res.status(r.found ? 200 : 404);
    return r.html;
  }

  @Public()
  @Get('lot/:id')
  @Header('Content-Type', 'text/html; charset=utf-8')
  async lot(
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    return this.send(res, await this.prerender.lotHtml(id));
  }

  @Public()
  @Get('catalogue')
  @Header('Content-Type', 'text/html; charset=utf-8')
  async catalogue(
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    return this.send(res, await this.prerender.catalogueHtml());
  }

  @Public()
  @Get('sale/:id')
  @Header('Content-Type', 'text/html; charset=utf-8')
  async sale(
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    return this.send(res, await this.prerender.saleHtml(id));
  }
}
