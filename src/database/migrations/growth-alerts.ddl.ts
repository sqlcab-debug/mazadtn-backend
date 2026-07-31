/**
 * Sprint G1.1 — Smart Alerts Engine : modèle de données ADDITIF & idempotent.
 *
 * 7 tables NOUVELLES et INDÉPENDANTES (préfixe growth_alert_*, schéma mazadtn,
 * AUCUNE FK dure vers le métier). `CREATE TABLE IF NOT EXISTS` → aucun impact si
 * déjà présent. Tables vides tant que le moteur est OFF (défaut). SHADOW only.
 */
export const GROWTH_ALERTS_STATEMENTS: { label: string; sql: string }[] = [
  // ── 1) Règles d'alerte configurables (Phase 3) ──
  {
    label: 'growth_alert_rules',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_alert_rules (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id     UUID NOT NULL,
      rule_type   VARCHAR(30) NOT NULL,
      label       VARCHAR(160),
      config      JSONB NOT NULL DEFAULT '{}'::jsonb,
      channel     VARCHAR(20) NOT NULL DEFAULT 'email',
      priority    VARCHAR(4)  NOT NULL DEFAULT 'P2',
      is_active   BOOLEAN NOT NULL DEFAULT true,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_alert_rules_user',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_alert_rules_user
          ON mazadtn.growth_alert_rules(user_id, is_active)`,
  },
  {
    label: 'idx_growth_alert_rules_type',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_alert_rules_type
          ON mazadtn.growth_alert_rules(rule_type, is_active)`,
  },

  // ── 2) Matches calculés (Phase 4) — SHADOW, jamais envoyé ──
  {
    label: 'growth_alert_matches',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_alert_matches (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      event_id      VARCHAR(80),
      event_type    VARCHAR(80) NOT NULL,
      user_id       UUID NOT NULL,
      rule_id       UUID,
      priority      VARCHAR(4)  NOT NULL DEFAULT 'P2',
      channel       VARCHAR(20) NOT NULL DEFAULT 'email',
      status        VARCHAR(30) NOT NULL DEFAULT 'MATCHED',
      reason        TEXT,
      lot_id        UUID,
      sale_id       UUID,
      scheduled_at  TIMESTAMPTZ,
      shadow        BOOLEAN NOT NULL DEFAULT true,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_alert_matches_user',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_alert_matches_user
          ON mazadtn.growth_alert_matches(user_id, created_at)`,
  },
  {
    label: 'idx_growth_alert_matches_event',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_alert_matches_event
          ON mazadtn.growth_alert_matches(event_type, status)`,
  },
  {
    // Idempotence : un même (event_id, user_id, rule) ne crée qu'un match.
    label: 'uq_growth_alert_matches_dedup',
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS uq_growth_alert_matches_dedup
          ON mazadtn.growth_alert_matches(event_id, user_id, COALESCE(rule_id, '00000000-0000-0000-0000-000000000000'::uuid))
          WHERE event_id IS NOT NULL`,
  },

  // ── 3) Historique des alertes calculées (Phase 4/6) ──
  {
    label: 'growth_alert_history',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_alert_history (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id     UUID NOT NULL,
      match_id    UUID,
      event_type  VARCHAR(80) NOT NULL,
      priority    VARCHAR(4)  NOT NULL DEFAULT 'P2',
      channel     VARCHAR(20) NOT NULL DEFAULT 'email',
      status      VARCHAR(30) NOT NULL DEFAULT 'MATCHED',
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_alert_history_user',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_alert_history_user
          ON mazadtn.growth_alert_history(user_id, created_at)`,
  },

  // ── 4) Préférences de canaux par utilisateur (Phase 8) ──
  {
    label: 'growth_alert_channels',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_alert_channels (
      user_id     UUID NOT NULL,
      channel     VARCHAR(20) NOT NULL,
      enabled     BOOLEAN NOT NULL DEFAULT true,
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, channel)
    )`,
  },

  // ── 5) Compteurs de fréquence (Phase 5) — capping par fenêtre glissante ──
  {
    label: 'growth_alert_frequency',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_alert_frequency (
      user_id      UUID NOT NULL,
      "window"     VARCHAR(10) NOT NULL,
      bucket_key   VARCHAR(24) NOT NULL,
      count        INTEGER NOT NULL DEFAULT 0,
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, "window", bucket_key)
    )`,
  },
  {
    label: 'idx_growth_alert_frequency_user',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_alert_frequency_user
          ON mazadtn.growth_alert_frequency(user_id, "window")`,
  },

  // ── 6) Templates d'alerte (Phase 6) — SHADOW, jamais rendus/envoyés ──
  {
    label: 'growth_alert_templates',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_alert_templates (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      key         VARCHAR(80) NOT NULL UNIQUE,
      event_type  VARCHAR(80),
      priority    VARCHAR(4)  NOT NULL DEFAULT 'P2',
      channel     VARCHAR(20) NOT NULL DEFAULT 'email',
      locale      VARCHAR(8)  NOT NULL DEFAULT 'fr',
      subject     VARCHAR(200),
      body        TEXT,
      is_active   BOOLEAN NOT NULL DEFAULT true,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },

  // ── 7) Audit append-only (Phase 10) ──
  {
    label: 'growth_alert_audit',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_alert_audit (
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
    label: 'idx_growth_alert_audit_action',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_alert_audit_action
          ON mazadtn.growth_alert_audit(action, created_at)`,
  },
];
