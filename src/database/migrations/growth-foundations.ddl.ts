/**
 * Sprint G0.2 — Growth Foundations : modèle de données ADDITIF & idempotent.
 *
 * 2 tables NOUVELLES et INDÉPENDANTES (aucune FK dure vers le métier) :
 *   - growth_outbox_events : transactional outbox (event-driven)
 *   - growth_ops_audit     : audit des opérations admin du Growth
 *
 * `CREATE TABLE IF NOT EXISTS` → aucun impact si déjà présent, aucune donnée
 * métier touchée. Tables vides tant que Growth est OFF (aucun wiring en G0.2).
 */
export const GROWTH_FOUNDATIONS_STATEMENTS: { label: string; sql: string }[] = [
  {
    label: 'growth_outbox_events table',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_outbox_events (
      id             UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
      event_id       UUID          NOT NULL UNIQUE,
      event_type     VARCHAR(100)  NOT NULL,
      event_version  INTEGER       NOT NULL DEFAULT 1,
      payload        JSONB         NOT NULL,
      metadata       JSONB,
      status         VARCHAR(20)   NOT NULL DEFAULT 'PENDING',
      priority       INTEGER       NOT NULL DEFAULT 100,
      occurred_at    TIMESTAMPTZ   NOT NULL,
      published_at   TIMESTAMPTZ,
      processed_at   TIMESTAMPTZ,
      retry_count    INTEGER       NOT NULL DEFAULT 0,
      last_error     TEXT,
      correlation_id VARCHAR(64),
      checksum       VARCHAR(64),
      created_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_outbox_status_prio',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_outbox_status_prio
          ON mazadtn.growth_outbox_events(status, priority, occurred_at)`,
  },
  {
    label: 'idx_growth_outbox_type',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_outbox_type
          ON mazadtn.growth_outbox_events(event_type)`,
  },
  {
    label: 'idx_growth_outbox_correlation',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_outbox_correlation
          ON mazadtn.growth_outbox_events(correlation_id)`,
  },
  {
    label: 'growth_ops_audit table',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_ops_audit (
      id          UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
      action      VARCHAR(60)   NOT NULL,
      actor_id    UUID,
      actor_role  VARCHAR(40),
      actor_email VARCHAR(190),
      target      VARCHAR(190),
      details     JSONB,
      ip          VARCHAR(64),
      created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_ops_audit_action',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_ops_audit_action
          ON mazadtn.growth_ops_audit(action, created_at)`,
  },
];
