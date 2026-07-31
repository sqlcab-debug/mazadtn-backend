/**
 * Sprint G0.3 — Growth Engine Core : modèle de données ADDITIF & idempotent.
 *
 * ~22 tables NOUVELLES et INDÉPENDANTES (préfixe growth_*, schéma mazadtn,
 * AUCUNE FK dure vers le métier). `CREATE TABLE IF NOT EXISTS` → aucun impact
 * si déjà présent. Tables vides tant que le moteur est OFF (défaut).
 */
export const GROWTH_ENGINE_STATEMENTS: { label: string; sql: string }[] = [
  // ── Phase 3 — Consentement marketing RGPD ──
  {
    label: 'growth_marketing_consents',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_marketing_consents (
      user_id          UUID PRIMARY KEY,
      email_opt_in     BOOLEAN NOT NULL DEFAULT false,
      sms_opt_in       BOOLEAN NOT NULL DEFAULT false,
      whatsapp_opt_in  BOOLEAN NOT NULL DEFAULT false,
      push_opt_in      BOOLEAN NOT NULL DEFAULT false,
      profiling_opt_in BOOLEAN NOT NULL DEFAULT false,
      ads_opt_in       BOOLEAN NOT NULL DEFAULT false,
      consent_source   VARCHAR(40),
      consent_version  VARCHAR(20) NOT NULL DEFAULT '1.0',
      accepted_at      TIMESTAMPTZ,
      revoked_at       TIMESTAMPTZ,
      ip_hash          VARCHAR(128),
      user_agent_hash  VARCHAR(128),
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'growth_consent_history',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_consent_history (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id     UUID NOT NULL,
      channel     VARCHAR(20) NOT NULL,
      opt_in      BOOLEAN NOT NULL,
      source      VARCHAR(40),
      version     VARCHAR(20),
      ip_hash     VARCHAR(128),
      ua_hash     VARCHAR(128),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_consent_history_user',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_consent_history_user
          ON mazadtn.growth_consent_history(user_id, created_at)`,
  },
  {
    label: 'growth_preferences',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_preferences (
      user_id            UUID PRIMARY KEY,
      language           VARCHAR(8) DEFAULT 'fr',
      frequency_cap_daily  INTEGER DEFAULT 3,
      frequency_cap_weekly INTEGER DEFAULT 10,
      quiet_hours        VARCHAR(20),
      categories         JSONB,
      updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  // ── Phase 4 — Event Schema Registry ──
  {
    label: 'growth_event_schemas',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_event_schemas (
      event_type    VARCHAR(100) NOT NULL,
      version       INTEGER NOT NULL DEFAULT 1,
      schema_json   JSONB NOT NULL,
      status        VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
      description   TEXT,
      producer      VARCHAR(80),
      consumers     JSONB,
      is_pii_safe   BOOLEAN NOT NULL DEFAULT true,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      deprecated_at TIMESTAMPTZ,
      PRIMARY KEY (event_type, version)
    )`,
  },
  // ── Phase 5 — Event Version Registry ──
  {
    label: 'growth_event_versions',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_event_versions (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      event_type   VARCHAR(100) NOT NULL,
      version      INTEGER NOT NULL,
      change_type  VARCHAR(20) NOT NULL,
      compatible   BOOLEAN NOT NULL DEFAULT true,
      supported_by JSONB,
      notes        TEXT,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  // ── Phase 6 — Event Priority Matrix ──
  {
    label: 'growth_event_priority',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_event_priority (
      event_type   VARCHAR(100) PRIMARY KEY,
      priority     VARCHAR(4) NOT NULL DEFAULT 'P2',
      realtime     BOOLEAN NOT NULL DEFAULT false,
      target_queue VARCHAR(40),
      retry        BOOLEAN NOT NULL DEFAULT true,
      dlq          BOOLEAN NOT NULL DEFAULT true,
      sla_seconds  INTEGER,
      consumers    JSONB,
      initial_mode VARCHAR(20) NOT NULL DEFAULT 'shadow',
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  // ── Phase 7 — Segmentation ──
  {
    label: 'growth_segments',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_segments (
      id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      key             VARCHAR(60) NOT NULL UNIQUE,
      label           VARCHAR(160) NOT NULL,
      description     TEXT,
      is_active       BOOLEAN NOT NULL DEFAULT true,
      mode            VARCHAR(20) NOT NULL DEFAULT 'shadow',
      member_count    INTEGER NOT NULL DEFAULT 0,
      last_computed_at TIMESTAMPTZ,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'growth_segment_rules',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_segment_rules (
      id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      segment_id UUID NOT NULL,
      rule_json  JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'growth_user_segments',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_user_segments (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      segment_key VARCHAR(60) NOT NULL,
      user_id     UUID NOT NULL,
      entered_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      run_id      UUID
    )`,
  },
  {
    label: 'idx_growth_user_segments',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_user_segments
          ON mazadtn.growth_user_segments(segment_key, user_id)`,
  },
  {
    label: 'growth_segment_audit',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_segment_audit (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      action      VARCHAR(40) NOT NULL,
      segment_key VARCHAR(60),
      details     JSONB,
      actor_id    UUID,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  // ── Phase 8 — Campaign Engine ──
  {
    label: 'growth_campaigns',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_campaigns (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name        VARCHAR(160) NOT NULL,
      status      VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
      channel     VARCHAR(20) NOT NULL DEFAULT 'INTERNAL',
      segment_key VARCHAR(60),
      description TEXT,
      config      JSONB,
      created_by  UUID,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'growth_campaign_steps',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_campaign_steps (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      campaign_id  UUID NOT NULL,
      step_order   INTEGER NOT NULL DEFAULT 1,
      channel      VARCHAR(20) NOT NULL,
      template_ref VARCHAR(120),
      delay_hours  INTEGER DEFAULT 0,
      config       JSONB,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'growth_campaign_events',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_campaign_events (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      campaign_id UUID NOT NULL,
      user_id     UUID,
      event_type  VARCHAR(40) NOT NULL,
      channel     VARCHAR(20),
      status      VARCHAR(20) NOT NULL DEFAULT 'SHADOW',
      shadow      BOOLEAN NOT NULL DEFAULT true,
      details     JSONB,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'growth_campaign_audit',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_campaign_audit (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      action      VARCHAR(40) NOT NULL,
      campaign_id UUID,
      details     JSONB,
      actor_id    UUID,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  // ── Phase 9 — Tracking Engine ──
  {
    label: 'growth_tracking_destinations',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_tracking_destinations (
      key              VARCHAR(40) PRIMARY KEY,
      label            VARCHAR(120) NOT NULL,
      kind             VARCHAR(40) NOT NULL,
      requires_consent BOOLEAN NOT NULL DEFAULT true,
      is_enabled       BOOLEAN NOT NULL DEFAULT false,
      config           JSONB,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'growth_tracking_events',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_tracking_events (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      event_type  VARCHAR(60) NOT NULL,
      user_id     UUID,
      destination VARCHAR(40) NOT NULL,
      payload     JSONB,
      consent_ok  BOOLEAN NOT NULL DEFAULT false,
      shadow      BOOLEAN NOT NULL DEFAULT true,
      status      VARCHAR(20) NOT NULL DEFAULT 'SHADOW',
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_tracking_events',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_tracking_events
          ON mazadtn.growth_tracking_events(destination, created_at)`,
  },
  {
    label: 'growth_tracking_audit',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_tracking_audit (
      id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      action     VARCHAR(40) NOT NULL,
      details    JSONB,
      actor_id   UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  // ── Phase 10 — Product Feed ──
  {
    label: 'growth_product_feed_runs',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_product_feed_runs (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      status       VARCHAR(20) NOT NULL DEFAULT 'SHADOW',
      item_count   INTEGER NOT NULL DEFAULT 0,
      shadow       BOOLEAN NOT NULL DEFAULT true,
      generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      notes        TEXT
    )`,
  },
  {
    label: 'growth_product_feed_items',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_product_feed_items (
      id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      run_id            UUID,
      lot_id            UUID,
      sale_id           UUID,
      title             VARCHAR(250),
      description       TEXT,
      price             NUMERIC(18,3),
      currency          VARCHAR(8) DEFAULT 'TND',
      category          VARCHAR(160),
      availability      VARCHAR(40),
      url               VARCHAR(600),
      image_url         VARCHAR(600),
      status            VARCHAR(20) NOT NULL DEFAULT 'SHADOW',
      last_generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_feed_items_run',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_feed_items_run
          ON mazadtn.growth_product_feed_items(run_id)`,
  },
  // ── Phase 11 — KPI Catalog ──
  {
    label: 'growth_kpis',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_kpis (
      key            VARCHAR(60) PRIMARY KEY,
      label          VARCHAR(160) NOT NULL,
      description    TEXT,
      category       VARCHAR(40),
      unit           VARCHAR(20),
      formula        TEXT,
      is_placeholder BOOLEAN NOT NULL DEFAULT false,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  // ── Phase 13 — Governance / Audit ──
  {
    label: 'growth_governance_audit',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_governance_audit (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      action      VARCHAR(60) NOT NULL,
      actor_id    UUID,
      actor_role  VARCHAR(40),
      actor_email VARCHAR(190),
      target      VARCHAR(190),
      details     JSONB,
      ip          VARCHAR(64),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_governance_audit',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_governance_audit
          ON mazadtn.growth_governance_audit(action, created_at)`,
  },
];
