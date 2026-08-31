/**
 * Phase 1 — AI Marketing Assistant : modèle de données ADDITIF & idempotent.
 * Tables NOUVELLES (schéma mazadtn, aucune FK dure). Vides et inertes tant que
 * `growth.ai.enabled` est OFF. AUCUNE PII stockée (empreinte d'entrée seulement).
 */
export const MARKETING_AI_STATEMENTS: { label: string; sql: string }[] = [
  {
    label: 'growth_ai_generation',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_ai_generation (
      id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      generation_type  VARCHAR(40) NOT NULL,
      entity_type      VARCHAR(20) NOT NULL DEFAULT 'LOT',
      entity_id        UUID,
      language         VARCHAR(8) NOT NULL DEFAULT 'fr',
      channel          VARCHAR(20),
      provider         VARCHAR(40) NOT NULL,
      model            VARCHAR(80),
      prompt_name      VARCHAR(80) NOT NULL,
      prompt_version   INTEGER NOT NULL DEFAULT 1,
      input_fingerprint VARCHAR(64),
      status           VARCHAR(20) NOT NULL DEFAULT 'OK',
      structured_output JSONB,
      token_usage      JSONB,
      cost_estimate    NUMERIC(12,6) NOT NULL DEFAULT 0,
      latency_ms       INTEGER,
      created_by       UUID,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_ai_generation_entity',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_ai_generation_entity
      ON mazadtn.growth_ai_generation (entity_type, entity_id, created_at DESC)`,
  },
  {
    label: 'idx_growth_ai_generation_fp',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_ai_generation_fp
      ON mazadtn.growth_ai_generation (input_fingerprint)`,
  },
  {
    label: 'growth_marketing_content_draft',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_marketing_content_draft (
      id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      generation_id    UUID,
      lot_id           UUID,
      channel          VARCHAR(20) NOT NULL,
      language         VARCHAR(8) NOT NULL DEFAULT 'fr',
      variant          VARCHAR(2) NOT NULL DEFAULT 'A',
      content          JSONB NOT NULL,
      status           VARCHAR(20) NOT NULL DEFAULT 'DRAFT',  -- DRAFT | APPROVED | REJECTED | INVALID
      created_by       UUID,
      reviewed_by      UUID,
      reviewed_at      TIMESTAMPTZ,
      rejection_reason TEXT,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_marketing_content_draft_lot',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_marketing_content_draft_lot
      ON mazadtn.growth_marketing_content_draft (lot_id, channel, created_at DESC)`,
  },
];
