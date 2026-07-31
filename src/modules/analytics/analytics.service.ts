import { Injectable, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';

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

  async trackPageView(
    page: string,
    userAgent: string,
    visitorId?: string,
    ipRaw?: string,
  ): Promise<void> {
    const browser = this.detectBrowser(userAgent || '');
    const geo = this.lookupGeo(ipRaw);
    await this.dataSource.query(
      `INSERT INTO mazadtn.page_views (page, browser, visitor_id, country_code, country, city)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [page || '/', browser, visitorId || null, geo.code, geo.country, geo.city],
    );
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

    return {
      todayVisitors:  Number(todayRow?.count  || 0),
      monthVisitors:  Number(monthRow?.count  || 0),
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
}
