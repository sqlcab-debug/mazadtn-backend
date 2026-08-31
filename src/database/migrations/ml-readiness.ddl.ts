/**
 * Phase 4 — Optimization / ML Readiness : modèle de données ADDITIF & idempotent
 * (schéma mazadtn, sans FK dure, AUCUNE PII). On stocke des MÉTADONNÉES de runs/résultats,
 * jamais une copie des données analytiques (le dataset se construit offline).
 *
 * Inertes tant que `growth.ml.enabled` est OFF (défaut). Aucune inférence ne déclenche
 * d'action métier : les prédictions shadow sont comparatives uniquement.
 */
export const ML_READINESS_STATEMENTS: { label: string; sql: string }[] = [
  {
    label: 'growth_ml_dataset_run',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_ml_dataset_run (
      id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      feature_version  VARCHAR(64) NOT NULL,
      label_name       VARCHAR(48) NOT NULL,
      row_count        INTEGER NOT NULL DEFAULT 0,
      positive_labels  INTEGER NOT NULL DEFAULT 0,
      negative_labels  INTEGER NOT NULL DEFAULT 0,
      history_days     INTEGER,
      max_missingness  NUMERIC(5,4),
      attribution_cov  NUMERIC(5,2),
      readiness_score  SMALLINT,
      readiness_status VARCHAR(16),
      dataset_fingerprint VARCHAR(64),
      blocking_issues  JSONB NOT NULL DEFAULT '[]'::jsonb,
      warnings         JSONB NOT NULL DEFAULT '[]'::jsonb,
      details          JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_by       UUID,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  { label: 'idx_growth_ml_dataset_run', sql: `CREATE INDEX IF NOT EXISTS idx_growth_ml_dataset_run ON mazadtn.growth_ml_dataset_run (created_at DESC)` },
  {
    label: 'growth_ml_model',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_ml_model (
      id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      model_name       VARCHAR(64) NOT NULL,
      model_version    VARCHAR(32) NOT NULL,
      feature_version  VARCHAR(64) NOT NULL,
      dataset_fingerprint VARCHAR(64),
      training_config  JSONB NOT NULL DEFAULT '{}'::jsonb,
      metrics          JSONB NOT NULL DEFAULT '{}'::jsonb,
      status           VARCHAR(24) NOT NULL DEFAULT 'CANDIDATE', -- CANDIDATE | REJECTED | SHADOW
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  { label: 'idx_growth_ml_model', sql: `CREATE INDEX IF NOT EXISTS idx_growth_ml_model ON mazadtn.growth_ml_model (model_name, created_at DESC)` },
  {
    label: 'growth_ml_evaluation',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_ml_evaluation (
      id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      dataset_run_id   UUID,
      label_name       VARCHAR(48) NOT NULL,
      feature_version  VARCHAR(64) NOT NULL,
      primary_metric   VARCHAR(24),
      rule_metrics     JSONB,
      model_metrics    JSONB,
      improvement_delta NUMERIC(7,4),
      verdict          VARCHAR(32) NOT NULL DEFAULT 'INSUFFICIENT_DATA',
      leakage_passed   BOOLEAN NOT NULL DEFAULT true,
      reasons          JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_by       UUID,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  { label: 'idx_growth_ml_evaluation', sql: `CREATE INDEX IF NOT EXISTS idx_growth_ml_evaluation ON mazadtn.growth_ml_evaluation (created_at DESC)` },
  {
    label: 'growth_ml_shadow_prediction',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_ml_shadow_prediction (
      id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      entity_type      VARCHAR(20) NOT NULL DEFAULT 'LOT',
      entity_id        UUID NOT NULL,
      model_name       VARCHAR(64) NOT NULL,
      model_version    VARCHAR(32) NOT NULL,
      feature_version  VARCHAR(64) NOT NULL,
      ml_probability   NUMERIC(6,5),
      ml_confidence    VARCHAR(10),
      rule_recommendation VARCHAR(30),
      rule_score       SMALLINT,
      agreement        BOOLEAN,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  { label: 'idx_growth_ml_shadow_prediction', sql: `CREATE INDEX IF NOT EXISTS idx_growth_ml_shadow_prediction ON mazadtn.growth_ml_shadow_prediction (entity_id, created_at DESC)` },
  {
    label: 'growth_ml_audit',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_ml_audit (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), action VARCHAR(48) NOT NULL,
      entity_id UUID, actor_id UUID, details JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
  },
];
