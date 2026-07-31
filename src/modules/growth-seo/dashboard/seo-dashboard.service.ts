import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * SeoDashboardService — observabilité SEO (lecture seule). Dérive des tables growth_seo_*.
 */
@Injectable()
export class SeoDashboardService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private async q(sql: string, params: any[] = []): Promise<any[]> {
    try { return (await this.ds.query(sql, params)) ?? []; } catch { return []; }
  }

  async overview() {
    const rows = await this.q(
      `SELECT
         (SELECT COUNT(*) FROM mazadtn.growth_seo_pages) AS pages,
         (SELECT COUNT(*) FROM mazadtn.growth_seo_pages WHERE status='ready') AS publishable,
         (SELECT COUNT(*) FROM mazadtn.growth_seo_pages WHERE published) AS published,
         (SELECT ROUND(AVG(seo_score)) FROM mazadtn.growth_seo_pages) AS avg_score,
         (SELECT COUNT(*) FROM mazadtn.growth_seo_keywords) AS keywords,
         (SELECT COUNT(DISTINCT kind) FROM mazadtn.growth_seo_sitemaps) AS sitemap_kinds`);
    const r = rows?.[0] ?? {};
    return {
      pages: Number(r.pages ?? 0),
      publishable: Number(r.publishable ?? 0),
      published: Number(r.published ?? 0),
      avgScore: Number(r.avg_score ?? 0),
      keywords: Number(r.keywords ?? 0),
      sitemapKinds: Number(r.sitemap_kinds ?? 0),
    };
  }

  pagesByType() {
    return this.q(
      `SELECT page_type, COUNT(*) AS n, COUNT(*) FILTER (WHERE status='ready') AS ready, ROUND(AVG(seo_score)) AS avg_score
       FROM mazadtn.growth_seo_pages GROUP BY page_type ORDER BY n DESC`);
  }

  topPages(limit = 50) {
    return this.q(
      `SELECT page_type, entity_key, path, title, seo_score, status, item_count
       FROM mazadtn.growth_seo_pages ORDER BY seo_score DESC LIMIT $1`, [Math.min(limit, 200)]);
  }

  listPages(limit = 100) {
    return this.q(
      `SELECT id, page_type, path, title, seo_score, status, item_count, computed_at
       FROM mazadtn.growth_seo_pages ORDER BY computed_at DESC NULLS LAST LIMIT $1`, [Math.min(limit, 500)]);
  }

  scoreDistribution() {
    return this.q(
      `SELECT (seo_score/10)*10 AS bucket, COUNT(*) AS n FROM mazadtn.growth_seo_pages GROUP BY bucket ORDER BY bucket`);
  }

  sitemaps() {
    return this.q(
      `SELECT DISTINCT ON (kind) kind, url_count, generated_at
       FROM mazadtn.growth_seo_sitemaps ORDER BY kind, generated_at DESC`);
  }

  /** Échantillon de JSON-LD généré (aperçu). */
  jsonldSample(limit = 5) {
    return this.q(
      `SELECT path, jsonld_json FROM mazadtn.growth_seo_pages
       WHERE jsonb_array_length(jsonld_json) > 0 ORDER BY seo_score DESC LIMIT $1`, [Math.min(limit, 20)]);
  }

  /** Couverture canonical / meta. */
  async canonicalCoverage() {
    const rows = await this.q(
      `SELECT
         COUNT(*) AS total,
         COUNT(*) FILTER (WHERE canonical IS NOT NULL AND canonical<>'') AS with_canonical,
         COUNT(*) FILTER (WHERE title IS NOT NULL AND description IS NOT NULL) AS with_meta,
         COUNT(*) FILTER (WHERE jsonb_array_length(jsonld_json) > 0) AS with_jsonld
       FROM mazadtn.growth_seo_pages`);
    const r = rows?.[0] ?? {};
    const total = Number(r.total ?? 0) || 1;
    return {
      total: Number(r.total ?? 0),
      canonicalRate: +(Number(r.with_canonical ?? 0) / total).toFixed(3),
      metaRate: +(Number(r.with_meta ?? 0) / total).toFixed(3),
      jsonldRate: +(Number(r.with_jsonld ?? 0) / total).toFixed(3),
    };
  }
}
