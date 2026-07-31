import { DEFAULT_SEO_WEIGHTS } from '../../modules/growth-seo/growth-seo.constants';

/**
 * Sprint G1.4 — SEO Intelligence Engine : modèle de données ADDITIF & idempotent.
 *
 * 7 tables NOUVELLES (+ growth_seo_weights pour la configurabilité), préfixe growth_seo_*,
 * schéma mazadtn, AUCUNE FK dure. `CREATE TABLE IF NOT EXISTS`. Tables vides tant que OFF.
 * SHADOW only — NE PUBLIE RIEN. Ne touche PAS au sitemap live existant.
 */

function sqlStr(s: string): string {
  return `'${String(s).replace(/'/g, "''")}'`;
}

const WEIGHT_SEED_SQL = (() => {
  const rows = DEFAULT_SEO_WEIGHTS.map(
    (w) => `('${w.key}', ${w.weight}, '${w.category}', ${sqlStr(w.description)})`,
  ).join(',\n      ');
  return `INSERT INTO mazadtn.growth_seo_weights (key, weight, category, description)
    VALUES\n      ${rows}
    ON CONFLICT (key) DO NOTHING`;
})();

export const GROWTH_SEO_STATEMENTS: { label: string; sql: string }[] = [
  // ── 1) Pages SEO préparées (landing pages, shadow) ──
  {
    label: 'growth_seo_pages',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_seo_pages (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      page_type    VARCHAR(30) NOT NULL,
      entity_key   VARCHAR(160) NOT NULL,
      locale       VARCHAR(8) NOT NULL DEFAULT 'fr',
      path         VARCHAR(300) NOT NULL,
      canonical    VARCHAR(400),
      title        VARCHAR(200),
      description  TEXT,
      meta_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
      jsonld_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
      seo_score    SMALLINT NOT NULL DEFAULT 0,
      status       VARCHAR(20) NOT NULL DEFAULT 'draft',
      item_count   INTEGER NOT NULL DEFAULT 0,
      shadow       BOOLEAN NOT NULL DEFAULT true,
      published    BOOLEAN NOT NULL DEFAULT false,
      computed_at  TIMESTAMPTZ,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'uq_growth_seo_pages',
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS uq_growth_seo_pages
          ON mazadtn.growth_seo_pages(page_type, entity_key, locale)`,
  },
  {
    label: 'idx_growth_seo_pages_score',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_seo_pages_score
          ON mazadtn.growth_seo_pages(seo_score, status)`,
  },

  // ── 2) Mots-clés SEO ──
  {
    label: 'growth_seo_keywords',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_seo_keywords (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      page_id     UUID,
      keyword     VARCHAR(160) NOT NULL,
      weight      NUMERIC(6,3) NOT NULL DEFAULT 1,
      source      VARCHAR(40),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_seo_keywords_page',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_seo_keywords_page
          ON mazadtn.growth_seo_keywords(page_id)`,
  },

  // ── 3) Scores SEO (détail + explication) ──
  {
    label: 'growth_seo_scores',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_seo_scores (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      page_id      UUID NOT NULL,
      score        SMALLINT NOT NULL DEFAULT 0,
      explanation  JSONB NOT NULL DEFAULT '[]'::jsonb,
      computed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_seo_scores_page',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_seo_scores_page
          ON mazadtn.growth_seo_scores(page_id, computed_at)`,
  },

  // ── 4) Historique ──
  {
    label: 'growth_seo_history',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_seo_history (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      page_type   VARCHAR(30),
      pages_count INTEGER NOT NULL DEFAULT 0,
      ready_count INTEGER NOT NULL DEFAULT 0,
      avg_score   NUMERIC(6,2),
      compute_ms  INTEGER,
      reason      VARCHAR(30),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },

  // ── 5) Sitemaps (shadow, jamais servis publiquement) ──
  {
    label: 'growth_seo_sitemaps',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_seo_sitemaps (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      kind         VARCHAR(30) NOT NULL,
      url_count    INTEGER NOT NULL DEFAULT 0,
      xml          TEXT,
      shadow       BOOLEAN NOT NULL DEFAULT true,
      generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_seo_sitemaps_kind',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_seo_sitemaps_kind
          ON mazadtn.growth_seo_sitemaps(kind, generated_at)`,
  },

  // ── 6) Redirects (règles préparées, shadow) ──
  {
    label: 'growth_seo_redirects',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_seo_redirects (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      from_path   VARCHAR(400) NOT NULL,
      to_path     VARCHAR(400) NOT NULL,
      code        SMALLINT NOT NULL DEFAULT 301,
      active      BOOLEAN NOT NULL DEFAULT false,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'uq_growth_seo_redirects',
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS uq_growth_seo_redirects
          ON mazadtn.growth_seo_redirects(from_path)`,
  },

  // ── 7) Audit ──
  {
    label: 'growth_seo_audit',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_seo_audit (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      action      VARCHAR(60) NOT NULL,
      actor_id    UUID,
      actor_role  VARCHAR(40),
      target      VARCHAR(120),
      details     JSONB,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_seo_audit_action',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_seo_audit_action
          ON mazadtn.growth_seo_audit(action, created_at)`,
  },

  // ── (+) Poids configurables (configurabilité, seedés) ──
  {
    label: 'growth_seo_weights',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_seo_weights (
      key         VARCHAR(80) PRIMARY KEY,
      weight      NUMERIC(12,4) NOT NULL DEFAULT 0,
      category    VARCHAR(30),
      description TEXT,
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  { label: 'growth_seo_weights_seed', sql: WEIGHT_SEED_SQL },
];
