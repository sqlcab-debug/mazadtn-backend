/**
 * Sprint G1.3 — Recommendation Activation Shadow : modèle de données ADDITIF & idempotent.
 *
 * 5 tables NOUVELLES et INDÉPENDANTES (préfixe growth_recommendation_*, schéma mazadtn,
 * AUCUNE FK dure). `CREATE TABLE IF NOT EXISTS`. Tables vides tant que OFF. SHADOW only.
 * AUCUNE PII brute (uniquement des identifiants + scores + explications).
 */
export const GROWTH_RECO_ACTIVATION_STATEMENTS: { label: string; sql: string }[] = [
  // ── 1) Expositions : ce que le moteur AURAIT affiché ──
  {
    label: 'growth_recommendation_exposures',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_recommendation_exposures (
      id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id           UUID,
      context           VARCHAR(30) NOT NULL,
      recommendation_id UUID,
      lot_id            UUID,
      sale_id           UUID,
      score             SMALLINT NOT NULL DEFAULT 0,
      rank              SMALLINT NOT NULL DEFAULT 0,
      explanation_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
      source            VARCHAR(40),
      shadow            BOOLEAN NOT NULL DEFAULT true,
      exposed_at        TIMESTAMPTZ,
      clicked_at        TIMESTAMPTZ,
      converted_at      TIMESTAMPTZ,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_reco_exposures_user',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_reco_exposures_user
          ON mazadtn.growth_recommendation_exposures(user_id, created_at)`,
  },
  {
    label: 'idx_growth_reco_exposures_ctx',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_reco_exposures_ctx
          ON mazadtn.growth_recommendation_exposures(context, created_at)`,
  },

  // ── 2) Décisions shadow (ex. enrichissement d'un match d'alerte) ──
  {
    label: 'growth_recommendation_decisions',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_recommendation_decisions (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id      UUID NOT NULL,
      context      VARCHAR(30) NOT NULL,
      lot_id       UUID,
      sale_id      UUID,
      match_id     UUID,
      score        SMALLINT NOT NULL DEFAULT 0,
      rank         SMALLINT,
      explanation_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      decision     VARCHAR(40) NOT NULL DEFAULT 'shadow_scored',
      source       VARCHAR(40),
      shadow       BOOLEAN NOT NULL DEFAULT true,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_reco_decisions_user',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_reco_decisions_user
          ON mazadtn.growth_recommendation_decisions(user_id, created_at)`,
  },

  // ── 3) Feedback (squelette — écrit si disponible, pas d'apprentissage) ──
  {
    label: 'growth_recommendation_feedback',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_recommendation_feedback (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id       UUID,
      exposure_id   UUID,
      lot_id        UUID,
      sale_id       UUID,
      feedback_type VARCHAR(20) NOT NULL,
      context       VARCHAR(30),
      shadow        BOOLEAN NOT NULL DEFAULT true,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_reco_feedback_type',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_reco_feedback_type
          ON mazadtn.growth_recommendation_feedback(feedback_type, created_at)`,
  },

  // ── 4) Audit d'activation ──
  {
    label: 'growth_recommendation_activation_audit',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_recommendation_activation_audit (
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
    label: 'idx_growth_reco_activation_audit',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_reco_activation_audit
          ON mazadtn.growth_recommendation_activation_audit(action, created_at)`,
  },

  // ── 5) Métriques qualité (Phase 9) ──
  {
    label: 'growth_recommendation_quality_metrics',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_recommendation_quality_metrics (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      metric_key  VARCHAR(60) NOT NULL,
      value       NUMERIC(10,4) NOT NULL DEFAULT 0,
      "window"    VARCHAR(20) NOT NULL DEFAULT 'all',
      details     JSONB,
      computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_reco_quality_key',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_reco_quality_key
          ON mazadtn.growth_recommendation_quality_metrics(metric_key, computed_at)`,
  },
];
