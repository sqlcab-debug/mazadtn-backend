/**
 * Phase 3 — Decision Engine : modèle de données ADDITIF & idempotent (schéma mazadtn,
 * sans FK dure, AUCUNE PII). Inertes tant que `growth.decisionEngine.enabled` est OFF.
 * Recommandations uniquement — jamais d'action exécutée.
 */
export const DECISION_ENGINE_STATEMENTS: { label: string; sql: string }[] = [
  {
    label: 'growth_decision_snapshot',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_decision_snapshot (
      id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      entity_type    VARCHAR(20) NOT NULL DEFAULT 'LOT',
      entity_id      UUID NOT NULL,
      sale_id        UUID,
      priority_score SMALLINT NOT NULL DEFAULT 0,
      confidence     VARCHAR(10) NOT NULL DEFAULT 'UNKNOWN',
      auction_phase  VARCHAR(16),
      funnel         VARCHAR(24),
      lot_state      VARCHAR(24),
      signals        JSONB NOT NULL DEFAULT '{}'::jsonb,
      components     JSONB NOT NULL DEFAULT '{}'::jsonb,
      matched_rules  JSONB NOT NULL DEFAULT '[]'::jsonb,
      recommendations JSONB NOT NULL DEFAULT '[]'::jsonb,
      input_fingerprint VARCHAR(64),
      engine_version VARCHAR(20) NOT NULL DEFAULT 'RULES_V1',
      shadow         BOOLEAN NOT NULL DEFAULT true,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at     TIMESTAMPTZ
    )`,
  },
  { label: 'idx_growth_decision_snapshot_entity', sql: `CREATE INDEX IF NOT EXISTS idx_growth_decision_snapshot_entity ON mazadtn.growth_decision_snapshot (entity_type, entity_id, created_at DESC)` },
  { label: 'idx_growth_decision_snapshot_priority', sql: `CREATE INDEX IF NOT EXISTS idx_growth_decision_snapshot_priority ON mazadtn.growth_decision_snapshot (priority_score DESC, created_at DESC)` },
  {
    label: 'growth_decision_recommendation',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_decision_recommendation (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      snapshot_id   UUID NOT NULL,
      entity_id     UUID,
      type          VARCHAR(30) NOT NULL,
      severity      VARCHAR(10) NOT NULL DEFAULT 'INFO',
      reason_code   VARCHAR(40) NOT NULL,
      confidence    VARCHAR(10) NOT NULL DEFAULT 'UNKNOWN',
      rule_id       VARCHAR(40), rule_version INTEGER DEFAULT 1,
      payload       JSONB,
      status        VARCHAR(20) NOT NULL DEFAULT 'NEW',  -- NEW | VIEWED | DISMISSED | APPLIED
      dismissed_by  UUID, dismissed_reason TEXT,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  { label: 'idx_growth_decision_recommendation', sql: `CREATE INDEX IF NOT EXISTS idx_growth_decision_recommendation ON mazadtn.growth_decision_recommendation (entity_id, status, created_at DESC)` },
  {
    label: 'growth_decision_alert',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_decision_alert (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      alert_type    VARCHAR(40) NOT NULL,
      entity_id     UUID,
      dedup_key     VARCHAR(80) NOT NULL,
      state         VARCHAR(16) NOT NULL DEFAULT 'OPEN',  -- OPEN | ACKNOWLEDGED | RESOLVED | SUPPRESSED
      occurrences   INTEGER NOT NULL DEFAULT 1,
      first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      details       JSONB, acknowledged_by UUID, resolved_at TIMESTAMPTZ,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  { label: 'uq_growth_decision_alert_dedup', sql: `CREATE UNIQUE INDEX IF NOT EXISTS uq_growth_decision_alert_dedup ON mazadtn.growth_decision_alert (dedup_key) WHERE state IN ('OPEN','ACKNOWLEDGED')` },
  {
    label: 'growth_decision_audit',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_decision_audit (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), action VARCHAR(48) NOT NULL,
      entity_id UUID, actor_id UUID, details JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
  },
];
