/**
 * Sprint G1.4A — Experimentation & Feature Management Platform : modèle de données ADDITIF
 * & idempotent. 8 tables NOUVELLES (préfixe growth_experiment(s)_*, schéma mazadtn, AUCUNE
 * FK dure). `CREATE TABLE IF NOT EXISTS`. Tables vides tant que OFF. AUCUNE expérimentation
 * active. Décisions auditables.
 */
export const GROWTH_EXPERIMENTS_STATEMENTS: { label: string; sql: string }[] = [
  // ── 1) Expériences ──
  {
    label: 'growth_experiments',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_experiments (
      id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      key             VARCHAR(80) NOT NULL UNIQUE,
      name            VARCHAR(160) NOT NULL,
      description     TEXT,
      feature_key     VARCHAR(80) NOT NULL,
      status          VARCHAR(20) NOT NULL DEFAULT 'draft',
      traffic_percent SMALLINT NOT NULL DEFAULT 0,
      default_variant VARCHAR(40) NOT NULL DEFAULT 'control',
      shadow          BOOLEAN NOT NULL DEFAULT true,
      created_by      UUID,
      scheduled_at    TIMESTAMPTZ,
      started_at      TIMESTAMPTZ,
      ended_at        TIMESTAMPTZ,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_experiments_feature',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_experiments_feature
          ON mazadtn.growth_experiments(feature_key, status)`,
  },

  // ── 2) Variantes ──
  {
    label: 'growth_experiment_variants',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_experiment_variants (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      experiment_id UUID NOT NULL,
      key           VARCHAR(40) NOT NULL,
      name          VARCHAR(120),
      weight        SMALLINT NOT NULL DEFAULT 50,
      is_control    BOOLEAN NOT NULL DEFAULT false,
      config        JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'uq_growth_experiment_variants',
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS uq_growth_experiment_variants
          ON mazadtn.growth_experiment_variants(experiment_id, key)`,
  },

  // ── 3) Audiences ──
  {
    label: 'growth_experiment_audiences',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_experiment_audiences (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      experiment_id UUID NOT NULL,
      audience_type VARCHAR(30) NOT NULL,
      config        JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_experiment_audiences_exp',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_experiment_audiences_exp
          ON mazadtn.growth_experiment_audiences(experiment_id)`,
  },

  // ── 4) Affectations (stables, déterministes) ──
  {
    label: 'growth_experiment_assignments',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_experiment_assignments (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      experiment_id UUID NOT NULL,
      subject_key   VARCHAR(120) NOT NULL,
      variant_key   VARCHAR(40) NOT NULL,
      in_traffic    BOOLEAN NOT NULL DEFAULT false,
      bucket        SMALLINT,
      shadow        BOOLEAN NOT NULL DEFAULT true,
      assigned_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'uq_growth_experiment_assignments',
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS uq_growth_experiment_assignments
          ON mazadtn.growth_experiment_assignments(experiment_id, subject_key)`,
  },

  // ── 5) Métriques (internes) ──
  {
    label: 'growth_experiment_metrics',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_experiment_metrics (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      experiment_id UUID NOT NULL,
      variant_key   VARCHAR(40),
      metric_key    VARCHAR(40) NOT NULL,
      value         NUMERIC(14,4) NOT NULL DEFAULT 0,
      "window"      VARCHAR(20) NOT NULL DEFAULT 'all',
      computed_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_experiment_metrics_exp',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_experiment_metrics_exp
          ON mazadtn.growth_experiment_metrics(experiment_id, metric_key, computed_at)`,
  },

  // ── 6) Guard rails ──
  {
    label: 'growth_experiment_guardrails',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_experiment_guardrails (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      experiment_id UUID NOT NULL,
      metric_key    VARCHAR(40) NOT NULL,
      threshold     NUMERIC(14,4) NOT NULL,
      direction     VARCHAR(10) NOT NULL DEFAULT 'above',
      action        VARCHAR(20) NOT NULL DEFAULT 'rollback',
      triggered_at  TIMESTAMPTZ,
      last_value    NUMERIC(14,4),
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_experiment_guardrails_exp',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_experiment_guardrails_exp
          ON mazadtn.growth_experiment_guardrails(experiment_id)`,
  },

  // ── 7) Historique (transitions d'état) ──
  {
    label: 'growth_experiment_history',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_experiment_history (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      experiment_id UUID NOT NULL,
      from_status   VARCHAR(20),
      to_status     VARCHAR(20) NOT NULL,
      reason        VARCHAR(120),
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_experiment_history_exp',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_experiment_history_exp
          ON mazadtn.growth_experiment_history(experiment_id, created_at)`,
  },

  // ── 8) Audit ──
  {
    label: 'growth_experiment_audit',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_experiment_audit (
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
    label: 'idx_growth_experiment_audit_action',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_experiment_audit_action
          ON mazadtn.growth_experiment_audit(action, created_at)`,
  },
];
