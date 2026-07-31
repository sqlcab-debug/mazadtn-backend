import { Controller, Get, Header } from '@nestjs/common';
import { Public } from '../security/decorators/public.decorator';
import { SitemapService } from './sitemap.service';

@Controller()
export class SitemapController {
  constructor(private readonly sitemap: SitemapService) {}

  /**
   * Sitemap dynamique — public. Servi sous le préfixe global → /api/sitemap.xml,
   * accessible via CloudFront (mazadtn.com/api/* → ALB → backend) et référencé
   * par le sitemap index statique + robots.txt.
   */
  @Public()
  @Get('sitemap.xml')
  @Header('Content-Type', 'application/xml; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=3600')
  async getSitemap(): Promise<string> {
    return this.sitemap.generate();
  }
}
