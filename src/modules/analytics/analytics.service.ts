import { Injectable, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { buildCommissionInvoiceHtml } from '../../common/commission-invoice.template';
import { renderHtmlToPdfBuffer } from '../../common/html-to-pdf.util';

const round3 = (x: number) => Math.round((Number(x) + Number.EPSILON) * 1000) / 1000;

// geoip-lite : base GeoIP EMBARQUÉE (offline, aucune API externe, aucune clé).
// require() volontaire (pas de @types) → typé localement pour éviter d'installer
// des déclarations et pour un typecheck local propre.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const geoip: {
  lookup: (ip: string) => { country?: string; region?: string; city?: string } | null;
} = require('geoip-lite');

@Injectable()
export class AnalyticsService implements OnModuleInit {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Déduit { code pays, nom pays FR, ville } depuis une IP (1re valeur de
   * X-Forwarded-For). RGPD-friendly : on ne stocke JAMAIS l'IP brute, seulement
   * la localisation dérivée. Renvoie des null si IP privée/inconnue.
   */
  private lookupGeo(ipRaw?: string): {
    code: string | null;
    country: string | null;
    city: string | null;
  } {
    const ip = String(ipRaw || '').split(',')[0].trim();
    if (!ip) return { code: null, country: null, city: null };
    try {
      const g = geoip.lookup(ip);
      if (!g || !g.country) return { code: null, country: null, city: null };
      let country = g.country;
      try {
        country =
          new Intl.DisplayNames(['fr'], { type: 'region' }).of(g.country) ||
          g.country;
      } catch {
        /* Intl indisponible → on garde le code ISO */
      }
      return { code: g.country, country, city: g.city ? String(g.city) : null };
    } catch {
      return { code: null, country: null, city: null };
    }
  }

  async onModuleInit() {
    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS mazadtn.page_views (
        id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
        visited_at TIMESTAMP NOT NULL DEFAULT NOW(),
        page VARCHAR(300),
        browser VARCHAR(100),
        visitor_id VARCHAR(64)
      );
    `);
    // Ajouter visitor_id si la table existait déjà sans cette colonne
    await this.dataSource.query(`
      ALTER TABLE mazadtn.page_views
        ADD COLUMN IF NOT EXISTS visitor_id VARCHAR(64);
    `).catch(() => {});
    // Colonnes de localisation (dérivées de l'IP, jamais l'IP brute)
    await this.dataSource.query(`
      ALTER TABLE mazadtn.page_views
        ADD COLUMN IF NOT EXISTS country_code VARCHAR(2),
        ADD COLUMN IF NOT EXISTS country      VARCHAR(80),
        ADD COLUMN IF NOT EXISTS city         VARCHAR(120);
    `).catch(() => {});
    // user_agent conservé pour audit/debug (les vues de bots ne sont PLUS insérées,
    // cf. isBotUserAgent → la métrique « visites » ne compte que des humains).
    await this.dataSource.query(`
      ALTER TABLE mazadtn.page_views
        ADD COLUMN IF NOT EXISTS user_agent VARCHAR(400);
    `).catch(() => {});
    await this.dataSource.query(`
      CREATE INDEX IF NOT EXISTS idx_page_views_visited_at ON mazadtn.page_views (visited_at);
    `);
  }

  detectBrowser(userAgent: string): string {
    if (!userAgent) return 'Autre';
    const ua = userAgent.toLowerCase();
    if (ua.includes('edg/') || ua.includes('edge/')) return 'Edge';
    if (ua.includes('chrome') && !ua.includes('chromium') && !ua.includes('edg')) return 'Chrome';
    if (ua.includes('firefox')) return 'Firefox';
    if (ua.includes('safari') && !ua.includes('chrome')) return 'Safari';
    if (ua.includes('opera') || ua.includes('opr/')) return 'Opera';
    if (ua.includes('chromium')) return 'Chromium';
    return 'Autre';
  }

  // Robots / crawlers / scanners / health-checks → EXCLUS de la métrique « visites »
  // (2026-09-08). Un UA vide est traité comme suspect. Volontairement large côté
  // robots, mais ne matche jamais un vrai navigateur (Chrome/Firefox/Safari/Edge
  // récents ne contiennent aucun de ces jetons).
  private static readonly BOT_UA_RE =
    /(bot|crawl|spider|slurp|headless|phantom|puppeteer|playwright|python|curl|wget|scan|semrush|ahrefs|mj12|dotbot|censys|masscan|go-http|okhttp|node-fetch|axios|java\/|libwww|http-?client|facebookexternalhit|whatsapp|chatgpt|gptbot|ccbot|bytespider|petalbot|amazonbot|yandex|bingpreview|elb-healthchecker|amazon cloudfront|uptimerobot|pingdom|statuscake|chrome\/56\.0\.2924\.87|msie 8\.0)/i;

  isBotUserAgent(userAgent?: string | null): boolean {
    const ua = String(userAgent || '').trim();
    if (!ua) return true; // UA vide = script/bot non identifié
    return AnalyticsService.BOT_UA_RE.test(ua);
  }

  async trackPageView(
    page: string,
    userAgent: string,
    visitorId?: string,
    ipRaw?: string,
  ): Promise<void> {
    // Ne PAS compter les robots dans « visites » (metric humaine).
    if (this.isBotUserAgent(userAgent)) return;
    const browser = this.detectBrowser(userAgent || '');
    const geo = this.lookupGeo(ipRaw);
    await this.dataSource.query(
      `INSERT INTO mazadtn.page_views (page, browser, visitor_id, country_code, country, city, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [page || '/', browser, visitorId || null, geo.code, geo.country, geo.city, String(userAgent || '').slice(0, 400)],
    );
  }

  /**
   * Chiffres PUBLICS réels (site vitrine) — aucune donnée fabriquée :
   *  - registeredUsers : total des comptes (enchérisseurs inscrits)
   *  - soldLots        : lots adjugés (status='sold')
   *  - saleRatePercent : taux de vente = sold / (sold+unsold) terminés
   */
  async getPublicStats(): Promise<{
    registeredUsers: number;
    soldLots: number;
    saleRatePercent: number;
    totalUniqueVisitors: number;
  }> {
    const [u] = await this.dataSource.query(
      `SELECT COUNT(*)::int AS n FROM mazadtn.users`,
    );
    const [l] = await this.dataSource.query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'sold')::int                     AS sold,
         COUNT(*) FILTER (WHERE status IN ('sold','unsold'))::int         AS finished
       FROM mazadtn.lots
       WHERE deleted_at IS NULL`,
    );
    // Visiteurs UNIQUES depuis la création de la plateforme : nombre de visiteurs
    // distincts (cookie/localStorage `mzd_vid` → visitor_id ; repli sur la ligne
    // page_views pour les visites très anciennes sans visitor_id). Tolérant si la
    // table page_views n'existe pas encore (repli 0).
    let totalUniqueVisitors = 0;
    try {
      const [v] = await this.dataSource.query(
        `SELECT COUNT(DISTINCT COALESCE(visitor_id, id::text))::int AS n
         FROM mazadtn.page_views`,
      );
      totalUniqueVisitors = Number(v?.n || 0);
    } catch {
      totalUniqueVisitors = 0;
    }
    const sold = Number(l?.sold || 0);
    const finished = Number(l?.finished || 0);
    return {
      registeredUsers: Number(u?.n || 0),
      soldLots: sold,
      saleRatePercent: finished > 0 ? Math.round((sold * 100) / finished) : 0,
      totalUniqueVisitors,
    };
  }

  /**
   * Factures COMMISSION MazadTN → vendeurs, agrégées PAR VENDEUR & PAR MOIS.
   * Source unique : financial_settlements LOCKED (commission plateforme HT/TVA/TTC),
   * joint aux lots (seller_id) + sellers (raison sociale). Usage comptable.
   * Retourne des lignes { year, month, sellerId, sellerName, lotCount, ht, vat, ttc }
   * triées récent→ancien. Le groupement année→mois + totaux se fait côté admin.
   */
  async getCommissionInvoices(): Promise<
    Array<{
      year: number;
      month: number;
      sellerId: string | null;
      sellerName: string | null;
      lotCount: number;
      ht: number;
      vat: number;
      ttc: number;
    }>
  > {
    const rows = await this.dataSource.query(`
      SELECT
        EXTRACT(YEAR  FROM fs.created_at)::int AS year,
        EXTRACT(MONTH FROM fs.created_at)::int AS month,
        l.seller_id::text                      AS seller_id,
        COALESCE(NULLIF(s.company_name, ''), NULLIF(s.display_name, ''), 'Vendeur') AS seller_name,
        COUNT(*)::int                          AS lot_count,
        COALESCE(SUM(fs.platform_commission_ht),  0)::float AS ht,
        COALESCE(SUM(fs.platform_commission_vat), 0)::float AS vat,
        COALESCE(SUM(fs.platform_commission_ttc), 0)::float AS ttc
      FROM mazadtn.financial_settlements fs
      JOIN mazadtn.lots l ON l.id = fs.lot_id
      LEFT JOIN mazadtn.sellers s ON s.id = l.seller_id
      WHERE fs.status = 'LOCKED'
        -- Exclure les vendeurs de TEST de la comptabilité (mêmes motifs que le catalogue).
        AND COALESCE(s.company_name,'') !~* '(test|demo|pilot|sample|huissier|f0\\.)'
        AND COALESCE(s.display_name,'') !~* '(test|demo|pilot|sample|huissier|f0\\.)'
      GROUP BY
        EXTRACT(YEAR  FROM fs.created_at),
        EXTRACT(MONTH FROM fs.created_at),
        l.seller_id,
        s.company_name,
        s.display_name
      ORDER BY year DESC, month DESC, ttc DESC
    `);
    return (rows || []).map((r: any) => ({
      year: Number(r.year),
      month: Number(r.month),
      sellerId: r.seller_id ?? null,
      sellerName: r.seller_name ?? null,
      lotCount: Number(r.lot_count || 0),
      ht: Number(r.ht || 0),
      vat: Number(r.vat || 0),
      ttc: Number(r.ttc || 0),
    }));
  }

  /**
   * Numéro de facture de commission STABLE par (vendeur, année, mois) : réutilisé
   * s'il existe déjà (idempotent), sinon généré FC-AAAA-NNNNN (séquence atomique)
   * et persisté. Transaction → pas de doublon ni de trou exploité.
   */
  private async resolveCommissionInvoiceNumber(
    sellerId: string,
    year: number,
    month: number,
    totals: { ht: number; vat: number; ttc: number },
    lotCount: number,
  ): Promise<{ invoiceNumber: string; issuedAt: string }> {
    return this.dataSource.transaction(async (manager) => {
      const existing = await manager.query(
        `SELECT invoice_number, issued_at FROM mazadtn.commission_invoices
          WHERE seller_id = $1 AND year = $2 AND month = $3 LIMIT 1`,
        [sellerId, year, month],
      );
      if (existing?.[0]?.invoice_number) {
        return { invoiceNumber: existing[0].invoice_number, issuedAt: existing[0].issued_at };
      }
      const seq = await manager.query(
        `INSERT INTO mazadtn.invoice_number_sequences (series, year, last_number)
         VALUES ('FC', $1, 1)
         ON CONFLICT (series, year)
         DO UPDATE SET last_number = mazadtn.invoice_number_sequences.last_number + 1, updated_at = NOW()
         RETURNING last_number`,
        [year],
      );
      const n = Number(seq?.[0]?.last_number);
      const invoiceNumber = `FC-${year}-${String(n).padStart(5, '0')}`;
      const ins = await manager.query(
        `INSERT INTO mazadtn.commission_invoices (seller_id, year, month, invoice_number, ht, vat, ttc, lot_count)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (seller_id, year, month)
         DO UPDATE SET invoice_number = mazadtn.commission_invoices.invoice_number
         RETURNING invoice_number, issued_at`,
        [sellerId, year, month, invoiceNumber, totals.ht, totals.vat, totals.ttc, lotCount],
      );
      return {
        invoiceNumber: ins?.[0]?.invoice_number || invoiceNumber,
        issuedAt: ins?.[0]?.issued_at || new Date().toISOString(),
      };
    });
  }

  /**
   * PDF de la facture de commission MazadTN → vendeur pour un (vendeur, année, mois).
   * Null si aucun règlement LOCKED sur la période. Numéro FC-AAAA-NNNNN idempotent.
   */
  async buildCommissionInvoicePdf(
    sellerId: string,
    year: number,
    month: number,
  ): Promise<{ buffer: Buffer; filename: string; invoiceNumber: string } | null> {
    const y = Number(year);
    const m = Number(month);
    if (!sellerId || !Number.isFinite(y) || !Number.isFinite(m)) return null;

    const rows = await this.dataSource.query(
      `SELECT l.lot_number, l.title,
              fs.adjudication_price, fs.platform_commission_ht,
              fs.platform_commission_vat, fs.platform_commission_ttc, fs.vat_rate
         FROM mazadtn.financial_settlements fs
         JOIN mazadtn.lots l ON l.id = fs.lot_id
        WHERE fs.status = 'LOCKED' AND l.seller_id = $1
          AND EXTRACT(YEAR FROM fs.created_at) = $2
          AND EXTRACT(MONTH FROM fs.created_at) = $3
        ORDER BY l.lot_number NULLS LAST, fs.created_at`,
      [sellerId, y, m],
    );
    if (!rows?.length) return null;

    const lines = rows.map((r: any) => ({
      lotNumber: r.lot_number ?? null,
      lotTitle: r.title ?? null,
      adjudicationPrice: Number(r.adjudication_price || 0),
      commissionHt: Number(r.platform_commission_ht || 0),
    }));
    const totals = rows.reduce(
      (a: any, r: any) => ({
        ht: round3(a.ht + Number(r.platform_commission_ht || 0)),
        vat: round3(a.vat + Number(r.platform_commission_vat || 0)),
        ttc: round3(a.ttc + Number(r.platform_commission_ttc || 0)),
      }),
      { ht: 0, vat: 0, ttc: 0 },
    );
    const vatRate = Number(rows[0]?.vat_rate || 19);

    const s = await this.dataSource.query(
      `SELECT company_name, display_name, tax_id, address FROM mazadtn.sellers WHERE id = $1 LIMIT 1`,
      [sellerId],
    );
    const sr = s?.[0] || {};
    const seller = {
      name: sr.company_name || sr.display_name || 'Vendeur',
      taxId: sr.tax_id || null,
      address: sr.address || null,
    };

    const { invoiceNumber, issuedAt } = await this.resolveCommissionInvoiceNumber(
      sellerId, y, m, totals, lines.length,
    );

    const html = buildCommissionInvoiceHtml({
      invoiceNumber, issuedAt, year: y, month: m, seller, lines, totals, vatRate,
    });
    const buffer = await renderHtmlToPdfBuffer(html);
    return { buffer, filename: `facture-commission-${invoiceNumber}.pdf`, invoiceNumber };
  }

  async getStats() {
    // Distinct visitors today
    const [todayRow] = await this.dataSource.query(`
      SELECT COUNT(DISTINCT COALESCE(visitor_id, id::text)) AS count
      FROM mazadtn.page_views
      WHERE DATE(visited_at) = CURRENT_DATE
    `);

    // Distinct visitors this month
    const [monthRow] = await this.dataSource.query(`
      SELECT COUNT(DISTINCT COALESCE(visitor_id, id::text)) AS count
      FROM mazadtn.page_views
      WHERE DATE_TRUNC('month', visited_at) = DATE_TRUNC('month', NOW())
    `);

    // Distinct visitors per day — last 30 days (fills gaps with 0)
    const visitorsByDay = await this.dataSource.query(`
      SELECT
        TO_CHAR(d.day, 'YYYY-MM-DD') AS date,
        COALESCE(v.cnt, 0)::int        AS count
      FROM generate_series(
        CURRENT_DATE - INTERVAL '29 days',
        CURRENT_DATE,
        INTERVAL '1 day'
      ) AS d(day)
      LEFT JOIN (
        SELECT DATE(visited_at) AS day,
               COUNT(DISTINCT COALESCE(visitor_id, id::text)) AS cnt
        FROM mazadtn.page_views
        WHERE visited_at >= NOW() - INTERVAL '30 days'
        GROUP BY DATE(visited_at)
      ) v ON v.day = d.day
      ORDER BY d.day ASC
    `);

    // Distinct visitors per month — last 12 months
    const visitorsByMonth = await this.dataSource.query(`
      SELECT
        TO_CHAR(m.month, 'YYYY-MM') AS month,
        COALESCE(v.cnt, 0)::int      AS count
      FROM generate_series(
        DATE_TRUNC('month', NOW()) - INTERVAL '11 months',
        DATE_TRUNC('month', NOW()),
        INTERVAL '1 month'
      ) AS m(month)
      LEFT JOIN (
        SELECT DATE_TRUNC('month', visited_at) AS month,
               COUNT(DISTINCT COALESCE(visitor_id, id::text)) AS cnt
        FROM mazadtn.page_views
        WHERE visited_at >= NOW() - INTERVAL '12 months'
        GROUP BY DATE_TRUNC('month', visited_at)
      ) v ON v.month = m.month
      ORDER BY m.month ASC
    `);

    // Browser breakdown — last 30 days (distinct visitors)
    const browsers = await this.dataSource.query(`
      SELECT browser, COUNT(DISTINCT COALESCE(visitor_id, id::text))::int AS count
      FROM mazadtn.page_views
      WHERE visited_at >= NOW() - INTERVAL '30 days'
      GROUP BY browser
      ORDER BY count DESC
    `);

    // Lots sold per day — last 30 days
    const lotsSoldByDay = await this.dataSource.query(`
      SELECT
        TO_CHAR(d.day, 'YYYY-MM-DD') AS date,
        COALESCE(s.cnt, 0)::int        AS count
      FROM generate_series(
        CURRENT_DATE - INTERVAL '29 days',
        CURRENT_DATE,
        INTERVAL '1 day'
      ) AS d(day)
      LEFT JOIN (
        SELECT DATE(updated_at) AS day, COUNT(*) AS cnt
        FROM mazadtn.lots
        WHERE status = 'sold'
          AND updated_at >= NOW() - INTERVAL '30 days'
        GROUP BY DATE(updated_at)
      ) s ON s.day = d.day
      ORDER BY d.day ASC
    `);

    // Total lots sold this month
    const [soldMonthRow] = await this.dataSource.query(`
      SELECT COUNT(*)::int AS count FROM mazadtn.lots
      WHERE status = 'sold'
        AND DATE_TRUNC('month', updated_at) = DATE_TRUNC('month', NOW())
    `);

    // Revenu plateforme du mois = commission (TTC) des règlements créés ce mois
    // (Financial Settlement Engine). Source unique du KPI « Revenus (mois) » du dashboard.
    const [commissionRow] = await this.dataSource.query(`
      SELECT COALESCE(SUM(platform_commission_ttc), 0) AS total
      FROM mazadtn.financial_settlements
      WHERE DATE_TRUNC('month', created_at) = DATE_TRUNC('month', NOW())
    `);

    // Commission plateforme par jour — 30 derniers jours (trous comblés à 0).
    // Source du graphe « Revenus (TND) » du dashboard (cohérent avec le KPI Revenus).
    const commissionByDay = await this.dataSource.query(`
      SELECT
        TO_CHAR(d.day, 'YYYY-MM-DD') AS date,
        COALESCE(s.total, 0)::float    AS value
      FROM generate_series(
        CURRENT_DATE - INTERVAL '29 days',
        CURRENT_DATE,
        INTERVAL '1 day'
      ) AS d(day)
      LEFT JOIN (
        SELECT DATE(created_at) AS day, SUM(platform_commission_ttc) AS total
        FROM mazadtn.financial_settlements
        WHERE created_at >= NOW() - INTERVAL '30 days'
        GROUP BY DATE(created_at)
      ) s ON s.day = d.day
      ORDER BY d.day ASC
    `);

    // Visiteurs par PAYS — 30 derniers jours (top 10, visiteurs distincts)
    const visitorsByCountry = await this.dataSource.query(`
      SELECT COALESCE(NULLIF(country, ''), 'Inconnu') AS country,
             COUNT(DISTINCT COALESCE(visitor_id, id::text))::int AS count
      FROM mazadtn.page_views
      WHERE visited_at >= NOW() - INTERVAL '30 days'
      GROUP BY COALESCE(NULLIF(country, ''), 'Inconnu')
      ORDER BY count DESC
      LIMIT 10
    `);

    // Visiteurs par VILLE — 30 derniers jours (top 10, ville renseignée)
    const visitorsByCity = await this.dataSource.query(`
      SELECT city,
             COUNT(DISTINCT COALESCE(visitor_id, id::text))::int AS count
      FROM mazadtn.page_views
      WHERE visited_at >= NOW() - INTERVAL '30 days'
        AND city IS NOT NULL AND city <> ''
      GROUP BY city
      ORDER BY count DESC
      LIMIT 10
    `);

    // Nombre total d'enchérisseurs = utilisateurs enregistrés en base.
    // (Table users sans soft-delete deleted_at ; on compte tous les comptes.)
    const [usersRow] = await this.dataSource.query(`
      SELECT COUNT(*)::int AS count FROM mazadtn.users
    `);

    // Visiteurs EN LIGNE = distinct visitor_id actifs dans les 5 dernières minutes.
    const [onlineRow] = await this.dataSource.query(`
      SELECT COUNT(DISTINCT COALESCE(visitor_id, id::text)) AS count
      FROM mazadtn.page_views
      WHERE visited_at > NOW() - INTERVAL '5 minutes'
    `);

    // UTILISATEURS CONNECTÉS = comptes authentifiés actifs dans les 2 dernières
    // minutes (last_seen_at rafraîchi par PresenceInterceptor + heartbeat front 45 s).
    // Fenêtre serrée (2 min) : un compte qui ferme l'onglet disparaît en <2 min ;
    // marge suffisante pour ne pas faire clignoter un utilisateur actif (2 heartbeats).
    // Différent des visiteurs anonymes ci-dessus : ici uniquement des COMPTES.
    const [onlineUsersRow] = await this.dataSource.query(`
      SELECT COUNT(*)::int AS count
      FROM mazadtn.users
      WHERE last_seen_at > NOW() - INTERVAL '2 minutes'
    `);

    return {
      todayVisitors:  Number(todayRow?.count  || 0),
      monthVisitors:  Number(monthRow?.count  || 0),
      onlineVisitors: Number(onlineRow?.count || 0),
      onlineUsers:    Number(onlineUsersRow?.count || 0),
      totalUsers:     Number(usersRow?.count  || 0),
      soldThisMonth:  Number(soldMonthRow?.count || 0),
      platformCommissionThisMonth: Number(commissionRow?.total || 0),
      commissionByDay,
      visitorsByDay,
      visitorsByMonth,
      browsers,
      lotsSoldByDay,
      visitorsByCountry,
      visitorsByCity,
    };
  }

  /**
   * Liste des visiteurs EN LIGNE (dernières 5 minutes) — une ligne par visiteur
   * distinct avec sa dernière page vue, navigateur, pays/ville et l'heure. Alimente
   * la section « Visiteurs en ligne » du monitoring (clic sur le KPI du dashboard).
   */
  async getOnlineVisitors(): Promise<any[]> {
    return this.dataSource.query(`
      SELECT visitor_id, page, browser, country, city, last_seen
      FROM (
        SELECT DISTINCT ON (COALESCE(visitor_id, id::text))
               COALESCE(visitor_id, id::text) AS visitor_id,
               page, browser, country, city, visited_at AS last_seen
        FROM mazadtn.page_views
        WHERE visited_at > NOW() - INTERVAL '5 minutes'
        ORDER BY COALESCE(visitor_id, id::text), visited_at DESC
      ) t
      ORDER BY last_seen DESC
      LIMIT 500
    `);
  }

  /**
   * Liste des UTILISATEURS CONNECTÉS (comptes authentifiés actifs dans les 5
   * dernières minutes). Une ligne par compte avec nom, e-mail, rôle, localisation
   * et heure de dernière activité (last_seen_at). Alimente la section
   * « Utilisateurs connectés » du monitoring (clic sur le KPI du dashboard).
   */
  async getOnlineUsers(): Promise<any[]> {
    return this.dataSource.query(`
      SELECT
        id,
        NULLIF(TRIM(CONCAT_WS(' ', first_name, last_name)), '') AS full_name,
        email,
        role,
        city,
        country,
        last_seen_at AS last_seen
      FROM mazadtn.users
      WHERE last_seen_at > NOW() - INTERVAL '2 minutes'
      ORDER BY last_seen_at DESC
      LIMIT 500
    `);
  }
}
