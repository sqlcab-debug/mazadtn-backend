import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import * as crypto from 'crypto';
import { GrowthConfigService } from '../../growth-foundations/config/growth-config.service';

/**
 * ProductFeedService — SQUELETTE du flux catalogue (lots actifs).
 * G0.3 : génération SHADOW uniquement (écrit en base), **aucune publication externe**
 * (pas d'appel Meta/Google). Gated `growth.productFeed.enabled`.
 */
@Injectable()
export class ProductFeedService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
  ) {}

  /** Génère un run SHADOW à partir des lots actifs (lecture seule du métier). */
  async generateShadow(): Promise<{ enabled: boolean; runId: string | null; items: number }> {
    if (!(await this.config.isProductFeedEnabled())) {
      return { enabled: false, runId: null, items: 0 };
    }
    const runId = crypto.randomUUID();
    await this.ds.query(
      `INSERT INTO mazadtn.growth_product_feed_runs (id, status, shadow, notes) VALUES ($1,'SHADOW',true,'génération shadow G0.3')`,
      [runId],
    );
    const lots = await this.ds.query(
      `SELECT id, sale_id, title, description, current_price, category_id, slug, image_url
       FROM mazadtn.lots WHERE status IN ('active','upcoming') LIMIT 1000`,
    );
    // On vide les items précédents (shadow) puis on réécrit.
    await this.ds.query(`DELETE FROM mazadtn.growth_product_feed_items`);
    for (const l of lots) {
      const url = `https://www.mazadtn.com/lot/${l.slug || l.id}`;
      await this.ds.query(
        `INSERT INTO mazadtn.growth_product_feed_items
           (run_id, lot_id, sale_id, title, description, price, currency, category, availability, url, image_url, status)
         VALUES ($1,$2,$3,$4,$5,$6,'TND',$7,'in stock',$8,$9,'SHADOW')`,
        [runId, l.id, l.sale_id, l.title, l.description, l.current_price ?? 0, l.category_id ?? null, url, l.image_url ?? null],
      );
    }
    await this.ds.query(
      `UPDATE mazadtn.growth_product_feed_runs SET item_count=$2, generated_at=NOW() WHERE id=$1`,
      [runId, lots.length],
    );
    return { enabled: true, runId, items: lots.length };
  }

  async status() {
    const run = (await this.ds.query(`SELECT * FROM mazadtn.growth_product_feed_runs ORDER BY generated_at DESC LIMIT 1`))?.[0] ?? null;
    return { enabled: await this.config.isProductFeedEnabled(), lastRun: run };
  }

  /** XML du dernier run SHADOW. Vide si le feed est désactivé (jamais d'appel externe). */
  async getXml(): Promise<string> {
    if (!(await this.config.isProductFeedEnabled())) {
      return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>MazadTN — feed désactivé</title></channel></rss>`;
    }
    const items = await this.ds.query(
      `SELECT title, description, price, currency, url, image_url, availability
       FROM mazadtn.growth_product_feed_items WHERE status='SHADOW' LIMIT 1000`,
    );
    const esc = (s: unknown) => String(s ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c] as string));
    const body = items
      .map(
        (i: any) =>
          `<item><g:title>${esc(i.title)}</g:title><g:description>${esc(i.description)}</g:description>` +
          `<g:price>${esc(i.price)} ${esc(i.currency)}</g:price><g:availability>${esc(i.availability)}</g:availability>` +
          `<g:link>${esc(i.url)}</g:link><g:image_link>${esc(i.image_url)}</g:image_link></item>`,
      )
      .join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>MazadTN</title>\n${body}\n</channel></rss>`;
  }
}
