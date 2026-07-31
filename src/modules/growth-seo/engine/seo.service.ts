import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GrowthConfigService } from '../../growth-foundations/config/growth-config.service';
import { SeoWeightsService } from '../weights.service';
import { SeoScorerService, SeoFacts } from '../scoring/seo-scorer.service';
import { MetaEngineService } from '../meta/meta-engine.service';
import { JsonLdService } from '../structured-data/jsonld.service';
import { SitemapEngineService, SitemapEntry } from '../sitemap/sitemap-engine.service';
import { SeoQualityService } from '../quality/seo-quality.service';
import {
  SEO_BUDGET_BANDS, SeoPageStatus, SeoPageType, slugify,
} from '../growth-seo.constants';

interface PageDraft {
  pageType: SeoPageType;
  entityKey: string;
  path: string;
  canonical: string;
  title: string;
  description: string;
  metaJson: any;
  jsonldJson: any[];
  score: number;
  explanation: any[];
  status: SeoPageStatus;
  itemCount: number;
  keywords: string[];
  issues: string[];
}

const CAP = { sellers: 50, comboCityCat: 60, budgetPerCat: 5, pages: 1000, minBudgetItems: 3 };

/**
 * SeoService — orchestrateur du SEO Intelligence Engine (SHADOW). Prépare des landing pages
 * (catégorie/ville/vendeur/huissier/type de vente + combinaisons) à partir du catalogue et
 * du Growth : score SEO, méta, JSON-LD, qualité, sitemaps — SANS RIEN PUBLIER. Reproductible,
 * explicable, gaté OFF. Ne lève jamais.
 */
@Injectable()
export class SeoService implements OnApplicationBootstrap {
  private readonly logger = new Logger('Seo');
  private readonly stats = { computes: 0, pages: 0, ready: 0, errors: 0, lastComputeMs: 0 };

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly weights: SeoWeightsService,
    private readonly scorer: SeoScorerService,
    private readonly meta: MetaEngineService,
    private readonly jsonld: JsonLdService,
    private readonly sitemap: SitemapEngineService,
    private readonly quality: SeoQualityService,
  ) {}

  getStats() {
    return { ...this.stats };
  }

  // ── Peuplement automatique (SHADOW, gaté growth.seoEngine.enabled) ──────────
  // recalculate() est AUTO-GATÉ (no-op {disabled:true} si le moteur est OFF) et
  // n'émet AUCUN event → sûr + non bloquant. Deux déclencheurs :
  //  - cron quotidien (04h UTC) : garde le tableau SEO Intelligence à jour ;
  //  - au démarrage (différé) : peuple immédiatement après un déploiement.
  @Cron('0 4 * * *')
  async scheduledRecalculate(): Promise<void> {
    try {
      const r = await this.recalculate();
      if (r && !r.disabled && !r.error) {
        this.logger.log(`[seo-cron] recalcul quotidien : ${r.pages} page(s), score moyen ${r.avgScore}`);
      }
    } catch (e: any) {
      this.logger.warn(`[seo-cron] recalcul échoué (non bloquant): ${e?.message}`);
    }
  }

  onApplicationBootstrap(): void {
    // Peuplement initial différé (laisse la base/app se stabiliser). Ne bloque JAMAIS le boot.
    setTimeout(() => {
      this.recalculate()
        .then((r) => {
          if (r && !r.disabled && !r.error) {
            this.logger.log(`[seo-boot] peuplement initial : ${r.pages} page(s), score moyen ${r.avgScore}`);
          }
        })
        .catch((e: any) => this.logger.warn(`[seo-boot] peuplement initial échoué (non bloquant): ${e?.message}`));
    }, 15_000);
  }

  private async q(sql: string, params: any[] = []): Promise<any[]> {
    try { return (await this.ds.query(sql, params)) ?? []; } catch { return []; }
  }

  // ─────────────────────── Calcul (in-memory, sans persistance) ───────────────────────
  async computeAll(): Promise<PageDraft[]> {
    const params = await this.weights.params();
    const nowMs = Date.now();
    const drafts: PageDraft[] = [];

    // Agrégats catalogue + intérêt.
    const [catRows, cityRows, sellerRows, saleTypeRows, comboRows, bailiffRows, budgetRows] = await Promise.all([
      this.q(`SELECT l.category_id AS key, c.name_fr AS name, COUNT(*) AS lots, COALESCE(SUM(l.bid_count),0) AS bids,
                      COALESCE(SUM(l.view_count),0) AS views, MAX(l.created_at) AS fresh
               FROM mazadtn.lots l LEFT JOIN mazadtn.categories c ON c.id=l.category_id
               WHERE l.deleted_at IS NULL AND l.status IN ('active','upcoming') AND l.category_id IS NOT NULL
               GROUP BY l.category_id, c.name_fr`),
      this.q(`SELECT l.location_governorate AS key, COUNT(*) AS lots, COALESCE(SUM(l.bid_count),0) AS bids,
                      COALESCE(SUM(l.view_count),0) AS views, MAX(l.created_at) AS fresh
               FROM mazadtn.lots l
               WHERE l.deleted_at IS NULL AND l.status IN ('active','upcoming') AND l.location_governorate IS NOT NULL
               GROUP BY l.location_governorate`),
      this.q(`SELECT l.seller_id AS key, COUNT(*) AS lots, COALESCE(SUM(l.bid_count),0) AS bids,
                      COALESCE(SUM(l.view_count),0) AS views, MAX(l.created_at) AS fresh
               FROM mazadtn.lots l
               WHERE l.deleted_at IS NULL AND l.status IN ('active','upcoming') AND l.seller_id IS NOT NULL
               GROUP BY l.seller_id ORDER BY COUNT(*) DESC LIMIT ${CAP.sellers}`),
      this.q(`SELECT s.sale_type AS key, COUNT(*) AS lots, COALESCE(SUM(l.bid_count),0) AS bids,
                      COALESCE(SUM(l.view_count),0) AS views, MAX(l.created_at) AS fresh
               FROM mazadtn.lots l JOIN mazadtn.sales s ON s.id=l.sale_id
               WHERE l.deleted_at IS NULL AND l.status IN ('active','upcoming') AND s.sale_type IS NOT NULL
               GROUP BY s.sale_type`),
      this.q(`SELECT l.category_id AS cat, c.name_fr AS cat_name, l.location_governorate AS city,
                      COUNT(*) AS lots, COALESCE(SUM(l.bid_count),0) AS bids, COALESCE(SUM(l.view_count),0) AS views, MAX(l.created_at) AS fresh
               FROM mazadtn.lots l LEFT JOIN mazadtn.categories c ON c.id=l.category_id
               WHERE l.deleted_at IS NULL AND l.status IN ('active','upcoming') AND l.category_id IS NOT NULL AND l.location_governorate IS NOT NULL
               GROUP BY l.category_id, c.name_fr, l.location_governorate ORDER BY COUNT(*) DESC LIMIT ${CAP.comboCityCat}`),
      this.q(`SELECT lr.bailiff_id AS key, COUNT(*) AS lots
               FROM mazadtn.legal_reviews lr WHERE lr.bailiff_id IS NOT NULL GROUP BY lr.bailiff_id LIMIT ${CAP.sellers}`),
      // Distribution réelle des lots par (catégorie, bande de budget) — sert à ne générer
      // que les pages catégorie×budget non vides (voir CAP.minBudgetItems). Bornes alignées
      // sur SEO_BUDGET_BANDS ; prix = enchère courante à défaut prix de départ.
      this.q(`SELECT l.category_id AS cat,
                      CASE
                        WHEN COALESCE(l.current_price, l.starting_price, 0) < 1000   THEN '0-1k'
                        WHEN COALESCE(l.current_price, l.starting_price, 0) < 5000   THEN '1k-5k'
                        WHEN COALESCE(l.current_price, l.starting_price, 0) < 20000  THEN '5k-20k'
                        WHEN COALESCE(l.current_price, l.starting_price, 0) < 100000 THEN '20k-100k'
                        ELSE '100k+'
                      END AS band,
                      COUNT(*) AS lots, COALESCE(SUM(l.bid_count),0) AS bids,
                      COALESCE(SUM(l.view_count),0) AS views, MAX(l.created_at) AS fresh
               FROM mazadtn.lots l
               WHERE l.deleted_at IS NULL AND l.status IN ('active','upcoming') AND l.category_id IS NOT NULL
               GROUP BY l.category_id, band`),
    ]);
    // Map (catégorie|bande) → agrégats réels de la bande.
    const budgetBandMap = new Map<string, any>();
    for (const b of budgetRows) budgetBandMap.set(`${b.cat}|${b.band}`, b);

    const interestByCategory = await this.interestMap('category');
    const interestByCity = await this.interestMap('region');
    const interestBySeller = await this.interestMap('seller');
    const paymentsByCategory = await this.paymentsMap();

    const facts = (row: any, interest: number, hasPay: boolean, completeness: number): SeoFacts => ({
      bidCount: Number(row.bids ?? 0), viewCount: Number(row.views ?? 0), lotCount: Number(row.lots ?? 0),
      interestUsers: interest, freshestLotMs: row.fresh ? new Date(row.fresh).getTime() : null,
      hasPayments: hasPay, completeness, nowMs,
    });

    // Catégories
    for (const r of catRows) {
      const name = r.name || 'Catégorie';
      drafts.push(this.buildDraft(SeoPageType.CATEGORY, String(r.key), name, `/categorie/${slugify(name)}`,
        r, params, interestByCategory.get(String(r.key)) ?? 0, (paymentsByCategory.get(String(r.key)) ?? 0) > 0, nowMs,
        [name, `enchères ${name}`, `${name} tunisie`]));
    }
    // Villes
    for (const r of cityRows) {
      const name = r.key;
      drafts.push(this.buildDraft(SeoPageType.CITY, String(r.key), name, `/ville/${slugify(name)}`,
        r, params, interestByCity.get(String(r.key)) ?? 0, false, nowMs,
        [name, `enchères ${name}`, `ventes judiciaires ${name}`]));
    }
    // Vendeurs
    for (const r of sellerRows) {
      const name = `Vendeur ${String(r.key).slice(0, 8)}`;
      drafts.push(this.buildDraft(SeoPageType.SELLER, String(r.key), name, `/vendeur/${r.key}`,
        r, params, interestBySeller.get(String(r.key)) ?? 0, false, nowMs, [name]));
    }
    // Types de vente
    for (const r of saleTypeRows) {
      const name = `Vente ${r.key}`;
      drafts.push(this.buildDraft(SeoPageType.SALE_TYPE, String(r.key), name, `/type-vente/${slugify(String(r.key))}`,
        r, params, 0, false, nowMs, [name, `enchères ${r.key}`]));
    }
    // Huissiers
    for (const r of bailiffRows) {
      const name = `Huissier ${String(r.key).slice(0, 8)}`;
      drafts.push(this.buildDraft(SeoPageType.BAILIFF, String(r.key), name, `/huissier/${r.key}`,
        { lots: r.lots, bids: 0, views: 0, fresh: null }, params, 0, false, nowMs, [name]));
    }
    // Combinaisons catégorie + ville
    for (const r of comboRows) {
      const catName = r.cat_name || 'Catégorie';
      const name = `${catName} à ${r.city}`;
      drafts.push(this.buildDraft(SeoPageType.CATEGORY_CITY, `${r.cat}|${r.city}`, name,
        `/categorie/${slugify(catName)}/ville/${slugify(r.city)}`, r, params,
        interestByCategory.get(String(r.cat)) ?? 0, false, nowMs, [name, `${catName} ${r.city}`]));
    }
    // Combinaisons catégorie + budget — UNIQUEMENT les bandes réellement peuplées
    // (≥ CAP.minBudgetItems lots). Évite les pages vides/minces (ex. « informatique 100k+ »
    // = 0 lot) qui tirent le score SEO moyen vers le bas. itemCount = compte RÉEL de la bande
    // (et non plus le total catégorie, qui était trompeur).
    for (const r of catRows.slice(0, 40)) {
      const catName = r.name || 'Catégorie';
      for (const band of SEO_BUDGET_BANDS.slice(0, CAP.budgetPerCat)) {
        const bandRow = budgetBandMap.get(`${r.key}|${band}`);
        if (Number(bandRow?.lots ?? 0) < CAP.minBudgetItems) continue; // bande vide/mince → non générée
        const name = `${catName} — budget ${band}`;
        drafts.push(this.buildDraft(SeoPageType.CATEGORY_BUDGET, `${r.key}|${band}`, name,
          `/categorie/${slugify(catName)}/budget/${band}`, bandRow, params,
          interestByCategory.get(String(r.key)) ?? 0, false, nowMs, [name, `${catName} ${band}`, `${catName} pas cher`]));
      }
    }

    return drafts.slice(0, CAP.pages);
  }

  private async interestMap(dimension: string): Promise<Map<string, number>> {
    const rows = await this.q(
      `SELECT key, COUNT(DISTINCT user_id) AS n FROM mazadtn.growth_interest_scores WHERE dimension=$1 GROUP BY key`,
      [dimension],
    );
    const m = new Map<string, number>();
    for (const r of rows) m.set(String(r.key), Number(r.n));
    return m;
  }

  private async paymentsMap(): Promise<Map<string, number>> {
    const rows = await this.q(
      `SELECT l.category_id AS key, COUNT(*) AS n FROM mazadtn.payments p
       JOIN mazadtn.lots l ON l.id = p.lot_id WHERE l.category_id IS NOT NULL GROUP BY l.category_id`,
    );
    const m = new Map<string, number>();
    for (const r of rows) m.set(String(r.key), Number(r.n));
    return m;
  }

  private buildDraft(
    pageType: SeoPageType, entityKey: string, name: string, path: string,
    row: any, params: any, interest: number, hasPay: boolean, nowMs: number, keywords: string[],
  ): PageDraft {
    const itemCount = Number(row.lots ?? 0);
    const metaObj = this.meta.build({ pageType, name, path, itemCount });
    const jsonldNodes = [
      this.jsonld.organization(),
      this.jsonld.breadcrumb([{ name: 'Accueil', path: '/' }, { name, path }]),
      this.jsonld.itemList(name, []),
    ];
    const jsonldValid = this.jsonld.validateAll(jsonldNodes).valid;
    const completeness = (metaObj.title && metaObj.description ? 0.5 : 0) + (jsonldValid ? 0.5 : 0);

    const facts: SeoFacts = {
      bidCount: Number(row.bids ?? 0), viewCount: Number(row.views ?? 0), lotCount: itemCount,
      interestUsers: interest, freshestLotMs: row.fresh ? new Date(row.fresh).getTime() : null,
      hasPayments: hasPay, completeness, nowMs,
    };
    const scored = this.scorer.score(facts, params);

    const qp = { path, canonical: metaObj.canonical, title: metaObj.title, description: metaObj.description, jsonld: jsonldNodes, itemCount };
    const issues = this.quality.checkPage(qp);
    const status = issues.length === 0 ? SeoPageStatus.READY
      : issues.includes('empty_page' as any) ? SeoPageStatus.INCOMPLETE : SeoPageStatus.INCOMPLETE;

    return {
      pageType, entityKey, path, canonical: metaObj.canonical, title: metaObj.title, description: metaObj.description,
      metaJson: metaObj, jsonldJson: jsonldNodes, score: scored.score, explanation: scored.explanation,
      status, itemCount, keywords, issues,
    };
  }

  // ─────────────────────── Persistance ───────────────────────
  private async persist(drafts: PageDraft[]): Promise<{ pages: number; ready: number }> {
    let ready = 0;
    for (const d of drafts) {
      if (d.status === SeoPageStatus.READY) ready++;
      const rows = await this.q(
        `INSERT INTO mazadtn.growth_seo_pages
           (page_type, entity_key, locale, path, canonical, title, description, meta_json, jsonld_json, seo_score, status, item_count, computed_at, updated_at)
         VALUES ($1,$2,'fr',$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),NOW())
         ON CONFLICT (page_type, entity_key, locale) DO UPDATE SET
           path=$3, canonical=$4, title=$5, description=$6, meta_json=$7, jsonld_json=$8,
           seo_score=$9, status=$10, item_count=$11, computed_at=NOW(), updated_at=NOW()
         RETURNING id`,
        [d.pageType, d.entityKey, d.path, d.canonical, d.title, d.description,
         JSON.stringify(d.metaJson), JSON.stringify(d.jsonldJson), d.score, d.status, d.itemCount],
      );
      const pageId = rows?.[0]?.id;
      if (pageId) {
        await this.q(`INSERT INTO mazadtn.growth_seo_scores (page_id, score, explanation) VALUES ($1,$2,$3)`,
          [pageId, d.score, JSON.stringify(d.explanation)]);
        await this.q(`DELETE FROM mazadtn.growth_seo_keywords WHERE page_id=$1`, [pageId]);
        for (const kw of d.keywords.slice(0, 10)) {
          await this.q(`INSERT INTO mazadtn.growth_seo_keywords (page_id, keyword, source) VALUES ($1,$2,'generated')`, [pageId, kw]);
        }
      }
    }

    // ── Prune : aligne le cache shadow sur le set courant en retirant les pages
    // qui ne sont plus générées (ex. bandes budget devenues vides — levier #1).
    // growth_seo_pages est un cache DÉRIVÉ, reconstruit à chaque recalcul ; sans ce
    // prune, `persist` n'ajoute/maj que (upsert) et laisse s'accumuler des pages
    // obsolètes qui fausseraient le dashboard. GARDE-FOU : ne JAMAIS purger si le
    // compute est vide (drafts=[]) → évite un wipe total sur un calcul dégénéré.
    if (drafts.length > 0) {
      const pts = drafts.map((d) => d.pageType);
      const eks = drafts.map((d) => d.entityKey);
      await this.q(
        `DELETE FROM mazadtn.growth_seo_pages p
         WHERE p.locale='fr'
           AND NOT EXISTS (
             SELECT 1 FROM unnest($1::text[], $2::text[]) AS v(pt, ek)
             WHERE v.pt = p.page_type AND v.ek = p.entity_key
           )`,
        [pts, eks],
      );
      // Balaye les enfants orphelins (scores/keywords dont la page a été retirée).
      // Basé sur NOT EXISTS (et non sur les ids RETURNING, dont la forme dépend du
      // driver) → robuste + idempotent ; réaligne aussi le compteur keywords du dashboard.
      await this.q(`DELETE FROM mazadtn.growth_seo_scores   s WHERE NOT EXISTS (SELECT 1 FROM mazadtn.growth_seo_pages p WHERE p.id = s.page_id)`);
      await this.q(`DELETE FROM mazadtn.growth_seo_keywords k WHERE NOT EXISTS (SELECT 1 FROM mazadtn.growth_seo_pages p WHERE p.id = k.page_id)`);
    }
    return { pages: drafts.length, ready };
  }

  // ─────────────────────── Sitemaps (shadow) ───────────────────────
  private async generateSitemaps(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    const write = async (kind: string, xml: string, count: number) => {
      await this.q(`INSERT INTO mazadtn.growth_seo_sitemaps (kind, url_count, xml) VALUES ($1,$2,$3)`, [kind, count, xml]);
      out[kind] = count;
    };

    // Lots
    const lots = await this.q(
      `SELECT id, slug, updated_at, image_url FROM mazadtn.lots
       WHERE deleted_at IS NULL AND status IN ('active','upcoming') ORDER BY updated_at DESC LIMIT 5000`);
    const lotEntries: SitemapEntry[] = lots.map((l: any) => ({
      loc: `/lot/${l.slug || l.id}`, lastmod: l.updated_at ? new Date(l.updated_at).toISOString().slice(0, 10) : null,
      images: l.image_url ? [l.image_url] : [],
    }));
    { const r = this.sitemap.buildUrlset(lotEntries); await write('lots', r.xml, r.count); }

    // Ventes
    const sales = await this.q(`SELECT id, updated_at FROM mazadtn.sales WHERE deleted_at IS NULL AND status IN ('active','upcoming') LIMIT 5000`);
    { const r = this.sitemap.buildUrlset(sales.map((s: any) => ({ loc: `/vente/${s.id}`, lastmod: s.updated_at ? new Date(s.updated_at).toISOString().slice(0, 10) : null }))); await write('sales', r.xml, r.count); }

    // Catégories / Villes / Vendeurs (depuis les pages préparées)
    for (const [kind, type] of [['categories', SeoPageType.CATEGORY], ['cities', SeoPageType.CITY], ['sellers', SeoPageType.SELLER]] as const) {
      const pages = await this.q(`SELECT path, updated_at FROM mazadtn.growth_seo_pages WHERE page_type=$1 LIMIT 5000`, [type]);
      const r = this.sitemap.buildUrlset(pages.map((p: any) => ({ loc: p.path, lastmod: p.updated_at ? new Date(p.updated_at).toISOString().slice(0, 10) : null })));
      await write(kind, r.xml, r.count);
    }

    // Images (lots avec image)
    const imgEntries: SitemapEntry[] = lots.filter((l: any) => l.image_url).map((l: any) => ({ loc: `/lot/${l.slug || l.id}`, images: [l.image_url] }));
    { const r = this.sitemap.buildUrlset(imgEntries); await write('images', r.xml, r.count); }

    // Index
    const idx = this.sitemap.buildIndex(Object.keys(out).map((k) => ({ loc: `/sitemap-${k}.xml` })));
    await write('index', idx.xml, idx.count);

    return out;
  }

  // ─────────────────────── API publiques du service ───────────────────────
  async recalculate(): Promise<any> {
    if (!(await this.config.isEnabled()) || !(await this.config.isSeoEngineEnabled())) {
      return { disabled: true, pages: 0 };
    }
    try {
      const t0 = Date.now();
      const drafts = await this.computeAll();
      const { pages, ready } = await this.persist(drafts);
      const sitemaps = await this.generateSitemaps();
      const computeMs = Date.now() - t0;
      this.stats.computes++; this.stats.pages = pages; this.stats.ready = ready; this.stats.lastComputeMs = computeMs;
      const avg = drafts.length ? Math.round(drafts.reduce((s, d) => s + d.score, 0) / drafts.length) : 0;
      await this.q(`INSERT INTO mazadtn.growth_seo_history (page_type, pages_count, ready_count, avg_score, compute_ms, reason) VALUES ('ALL',$1,$2,$3,$4,'recalculate')`, [pages, ready, avg, computeMs]);
      await this.q(`INSERT INTO mazadtn.growth_seo_audit (action, target, details) VALUES ('seo_recalculate','ALL',$1)`, [JSON.stringify({ pages, ready, sitemaps, computeMs })]);
      return { disabled: false, pages, ready, avgScore: avg, sitemaps, computeMs };
    } catch (e: any) {
      this.stats.errors++;
      this.logger.warn(`recalculate échec (non bloquant): ${e?.message}`);
      return { disabled: false, pages: 0, error: true };
    }
  }

  /** Replay : recalcule deux fois en mémoire et prouve la reproductibilité des scores. */
  async replay(): Promise<any> {
    if (!(await this.config.isEnabled()) || !(await this.config.isSeoEngineEnabled())) {
      return { disabled: true };
    }
    const a = await this.computeAll();
    const b = await this.computeAll();
    const key = (d: PageDraft[]) => JSON.stringify(d.map((x) => [x.pageType, x.entityKey, x.score]).sort());
    const reproducible = key(a) === key(b);
    await this.q(`INSERT INTO mazadtn.growth_seo_audit (action, target, details) VALUES ('seo_replay','ALL',$1)`, [JSON.stringify({ reproducible, pages: a.length })]);
    return { reproducible, pages: a.length };
  }

  /** SEO Health : synthèse qualité sur les pages persistées. */
  async health(): Promise<any> {
    const rows = await this.q(
      `SELECT status, COUNT(*) AS n, ROUND(AVG(seo_score)) AS avg FROM mazadtn.growth_seo_pages GROUP BY status`);
    const byStatus: Record<string, any> = {};
    let total = 0;
    for (const r of rows) { byStatus[r.status] = { count: Number(r.n), avgScore: Number(r.avg ?? 0) }; total += Number(r.n); }
    const pages = await this.q(`SELECT path, canonical, title, description, jsonld_json, item_count FROM mazadtn.growth_seo_pages LIMIT 2000`);
    const qp = pages.map((p: any) => ({ path: p.path, canonical: p.canonical, title: p.title, description: p.description, jsonld: p.jsonld_json, itemCount: p.item_count }));
    const duplicates = this.quality.findDuplicates(qp);
    const redirects = await this.q(`SELECT from_path, to_path FROM mazadtn.growth_seo_redirects`);
    const redirectLoops = this.quality.findRedirectLoops(redirects as any);
    const issueCounts: Record<string, number> = {};
    for (const p of qp) for (const iss of this.quality.checkPage(p)) issueCounts[iss] = (issueCounts[iss] ?? 0) + 1;
    return { total, byStatus, duplicates: duplicates.length, redirectLoops: redirectLoops.length, issues: issueCounts };
  }
}
