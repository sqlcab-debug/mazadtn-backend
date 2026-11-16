/**
 * Phase 5 — Temporal Data Instrumentation : modèle de données ADDITIF & idempotent
 * (schéma mazadtn, sans FK dure, AUCUNE PII).
 *
 * - `growth_lot_temporal_snapshot` : IMMUABLE (§5), features connues à `captured_at`,
 *   idempotence via UNIQUE (lot_id, bucket, snapshot_version) (§11).
 * - `growth_lot_outcome` : labels FUTURS, table SÉPARÉE (§22/§24), remplie APRÈS clôture.
 * - `growth_temporal_audit` : traçabilité.
 *
 * Inertes tant que `growth.temporalCollection.enabled` est OFF (défaut). Aucune vue SQL ne
 * fusionne outcomes et snapshots historiques (§25). No DROP / no destructive ALTER (§55).
 */
export const TEMPORAL_COLLECTION_STATEMENTS: { label: string; sql: string }[] = [
  {
    label: 'growth_lot_temporal_snapshot',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_lot_temporal_snapshot (
      id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      lot_id             UUID NOT NULL,
      sale_id            UUID,
      captured_at        TIMESTAMPTZ NOT NULL,
      auction_start_at   TIMESTAMPTZ,
      auction_end_at     TIMESTAMPTZ,
      auction_phase      VARCHAR(16),
      hours_to_end       NUMERIC(10,2),
      checkpoint_label   VARCHAR(8),
      lot_views          INTEGER,
      unique_visitors    INTEGER,
      favorites          INTEGER,
      registrations      INTEGER,
      bidders            INTEGER,
      bids               INTEGER,
      marketing_readiness SMALLINT,
      tracking_quality   NUMERIC(4,3),
      attribution_quality NUMERIC(4,3),
      campaign_exists    BOOLEAN NOT NULL DEFAULT false,
      campaign_status    VARCHAR(24),
      quality            VARCHAR(16) NOT NULL DEFAULT 'COMPLETE',
      quality_reasons    JSONB NOT NULL DEFAULT '[]'::jsonb,
      capture_trigger    VARCHAR(12) NOT NULL DEFAULT 'PERIODIC',
      bucket             BIGINT NOT NULL,
      snapshot_version   SMALLINT NOT NULL DEFAULT 1,
      source_version     VARCHAR(32) NOT NULL DEFAULT 'lots.counters.v1',
      created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  // Idempotence (§11) : un seul snapshot logique par (lot, bucket, version).
  { label: 'uq_growth_lot_temporal_snapshot', sql: `CREATE UNIQUE INDEX IF NOT EXISTS uq_growth_lot_temporal_snapshot ON mazadtn.growth_lot_temporal_snapshot (lot_id, bucket, snapshot_version)` },
  { label: 'idx_glts_lot_captured', sql: `CREATE INDEX IF NOT EXISTS idx_glts_lot_captured ON mazadtn.growth_lot_temporal_snapshot (lot_id, captured_at DESC)` },
  { label: 'idx_glts_sale_captured', sql: `CREATE INDEX IF NOT EXISTS idx_glts_sale_captured ON mazadtn.growth_lot_temporal_snapshot (sale_id, captured_at DESC)` },
  { label: 'idx_glts_phase', sql: `CREATE INDEX IF NOT EXISTS idx_glts_phase ON mazadtn.growth_lot_temporal_snapshot (auction_phase)` },
  { label: 'idx_glts_captured', sql: `CREATE INDEX IF NOT EXISTS idx_glts_captured ON mazadtn.growth_lot_temporal_snapshot (captured_at DESC)` },
  {
    label: 'growth_lot_outcome',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_lot_outcome (
      lot_id             UUID PRIMARY KEY,
      sale_id            UUID,
      auction_ended_at   TIMESTAMPTZ NOT NULL,
      had_bidder         BOOLEAN NOT NULL DEFAULT false,
      bidder_count       INTEGER NOT NULL DEFAULT 0,
      bid_count          INTEGER NOT NULL DEFAULT 0,
      sold               BOOLEAN NOT NULL DEFAULT false,
      winning_bid_amount NUMERIC(14,3),
      payment_completed  BOOLEAN,
      commission_amount  NUMERIC(14,3),
      outcome_recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  { label: 'idx_growth_lot_outcome_sale', sql: `CREATE INDEX IF NOT EXISTS idx_growth_lot_outcome_sale ON mazadtn.growth_lot_outcome (sale_id)` },
  {
    label: 'growth_temporal_audit',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_temporal_audit (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), action VARCHAR(48) NOT NULL,
      entity_id UUID, actor_id UUID, details JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
  },
  // ── Alerting temporel runtime (Phase 5C-PROD remediation) — additif, aucune PII ──
  {
    label: 'growth_temporal_alert',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_temporal_alert (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      alert_type    VARCHAR(40) NOT NULL,
      severity      VARCHAR(10) NOT NULL DEFAULT 'WARNING',
      fingerprint   VARCHAR(64) NOT NULL,
      scope         VARCHAR(40) NOT NULL DEFAULT 'collector',
      state         VARCHAR(16) NOT NULL DEFAULT 'OPEN',  -- OPEN | ACKNOWLEDGED | RESOLVED
      occurrences   INTEGER NOT NULL DEFAULT 1,
      first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      resolved_at   TIMESTAMPTZ,
      details       JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  // Dédup (§16) : une seule alerte ACTIVE (OPEN/ACK) par fingerprint stable.
  { label: 'uq_growth_temporal_alert_active', sql: `CREATE UNIQUE INDEX IF NOT EXISTS uq_growth_temporal_alert_active ON mazadtn.growth_temporal_alert (fingerprint) WHERE state IN ('OPEN','ACKNOWLEDGED')` },
  { label: 'idx_growth_temporal_alert', sql: `CREATE INDEX IF NOT EXISTS idx_growth_temporal_alert ON mazadtn.growth_temporal_alert (state, severity, last_seen_at DESC)` },
];
