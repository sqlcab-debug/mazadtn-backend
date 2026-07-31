import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { SecurityModule } from '../security/security.module';
import { GrowthFoundationsModule } from '../growth-foundations/growth-foundations.module';
import { GrowthEngineModule } from '../growth-engine/growth-engine.module';
import { SeoWeightsService } from './weights.service';
import { SeoScorerService } from './scoring/seo-scorer.service';
import { MetaEngineService } from './meta/meta-engine.service';
import { JsonLdService } from './structured-data/jsonld.service';
import { SitemapEngineService } from './sitemap/sitemap-engine.service';
import { SeoQualityService } from './quality/seo-quality.service';
import { SeoService } from './engine/seo.service';
import { SeoDashboardService } from './dashboard/seo-dashboard.service';
import { SeoAdminController } from './seo-admin.controller';

/**
 * GrowthSeoModule — SEO Intelligence Engine (Sprint G1.4).
 *
 * SOURCE OFFICIELLE (future) de toutes les données SEO. 100 % ADDITIF, gaté
 * `growth.enabled` + `growth.seoEngine.enabled` (OFF par défaut), **SHADOW — NE PUBLIE
 * RIEN**. Prépare landing pages / méta / JSON-LD / sitemaps à partir du catalogue + Interest
 * Graph (lecture seule). AUCUN appel externe, AUCUNE IA, AUCUNE modif métier. NE TOUCHE PAS
 * au sitemap live (`modules/sitemap`) ni au prerender. Poids configurables (growth_seo_weights).
 * Conçu pour publier progressivement les pages validées dans un sprint futur SANS changer
 * l'architecture (drapeau `published` + statut `ready`).
 */
@Module({
  imports: [ConfigModule, GrowthFoundationsModule, GrowthEngineModule, SecurityModule],
  controllers: [SeoAdminController],
  providers: [
    SeoWeightsService,
    SeoScorerService,
    MetaEngineService,
    JsonLdService,
    SitemapEngineService,
    SeoQualityService,
    SeoService,
    SeoDashboardService,
  ],
})
export class GrowthSeoModule {}
