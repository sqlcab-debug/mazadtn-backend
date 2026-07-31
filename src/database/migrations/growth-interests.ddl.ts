import { DEFAULT_SIGNAL_WEIGHTS } from '../../modules/growth-interests/growth-interests.constants';

/**
 * Sprint G1.2A — Interest Graph Engine : modèle de données ADDITIF & idempotent.
 *
 * 7 tables NOUVELLES et INDÉPENDANTES (préfixe growth_interest_*, schéma mazadtn,
 * AUCUNE FK dure vers le métier). `CREATE TABLE IF NOT EXISTS` → aucun impact si déjà
 * présent. Tables vides tant que le moteur est OFF (défaut). SHADOW only. Les poids par
 * défaut sont SEEDÉS (INSERT ... ON CONFLICT DO NOTHING) : configurables ensuite en base.
 */

/** Seed idempotent des poids/paramètres configurables. */
const WEIGHT_SEED_SQL = (() => {
  const rows = DEFAULT_SIGNAL_WEIGHTS.map(
    (w) => `('${w.key}', ${w.weight}, '${w.category}', ${sqlStr(w.description)})`,
  ).join(',\n      ');
  return `INSERT INTO mazadtn.growth_interest_weights (key, weight, category, description)
    VALUES\n      ${rows}
    ON CONFLICT (key) DO NOTHING`;
})();

function sqlStr(s: string): string {
  return `'${String(s).replace(/'/g, "''")}'`;
}

export const GROWTH_INTERESTS_STATEMENTS: { label: string; sql: string }[] = [
  // ── 1) Profils d'intérêt (une ligne par utilisateur) ──
  {
    label: 'growth_interest_profiles',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_interest_profiles (
      user_id          UUID PRIMARY KEY,
      top_category     VARCHAR(80),
      top_city         VARCHAR(120),
      top_seller       UUID,
      budget_band      VARCHAR(20),
      activity_level   VARCHAR(20),
      segments         JSONB NOT NULL DEFAULT '[]'::jsonb,
      score_summary    JSONB NOT NULL DEFAULT '{}'::jsonb,
      event_count      INTEGER NOT NULL DEFAULT 0,
      last_activity_at TIMESTAMPTZ,
      computed_at      TIMESTAMPTZ,
      shadow           BOOLEAN NOT NULL DEFAULT true,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_interest_profiles_computed',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_interest_profiles_computed
          ON mazadtn.growth_interest_profiles(computed_at)`,
  },

  // ── 2) Scores par (utilisateur, dimension, clé) ──
  {
    label: 'growth_interest_scores',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_interest_scores (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id       UUID NOT NULL,
      dimension     VARCHAR(30) NOT NULL,
      key           VARCHAR(120) NOT NULL,
      score         NUMERIC(14,4) NOT NULL DEFAULT 0,
      score_0_100   SMALLINT NOT NULL DEFAULT 0,
      confidence    NUMERIC(6,3) NOT NULL DEFAULT 1,
      event_count   INTEGER NOT NULL DEFAULT 0,
      last_event_at TIMESTAMPTZ,
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'uq_growth_interest_scores',
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS uq_growth_interest_scores
          ON mazadtn.growth_interest_scores(user_id, dimension, key)`,
  },
  {
    label: 'idx_growth_interest_scores_dim',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_interest_scores_dim
          ON mazadtn.growth_interest_scores(dimension, key)`,
  },

  // ── 3) Journal des signaux (source reproductible du recalcul) ──
  {
    label: 'growth_interest_events',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_interest_events (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id     UUID NOT NULL,
      event_type  VARCHAR(80) NOT NULL,
      dimension   VARCHAR(30) NOT NULL,
      key         VARCHAR(120) NOT NULL,
      weight      NUMERIC(10,3) NOT NULL DEFAULT 0,
      confidence  NUMERIC(6,3) NOT NULL DEFAULT 1,
      source      VARCHAR(80),
      occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_interest_events_user',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_interest_events_user
          ON mazadtn.growth_interest_events(user_id, occurred_at)`,
  },

  // ── 4) Historique des scores (évolution) ──
  {
    label: 'growth_interest_history',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_interest_history (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id     UUID NOT NULL,
      dimension   VARCHAR(30) NOT NULL,
      key         VARCHAR(120) NOT NULL,
      score_0_100 SMALLINT NOT NULL DEFAULT 0,
      reason      VARCHAR(40),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_interest_history_user',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_interest_history_user
          ON mazadtn.growth_interest_history(user_id, created_at)`,
  },

  // ── 5) Poids / paramètres configurables ──
  {
    label: 'growth_interest_weights',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_interest_weights (
      key         VARCHAR(80) PRIMARY KEY,
      weight      NUMERIC(12,4) NOT NULL DEFAULT 0,
      category    VARCHAR(30),
      description TEXT,
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  { label: 'growth_interest_weights_seed', sql: WEIGHT_SEED_SQL },

  // ── 6) Snapshots de profil (reproductibilité / évolution) ──
  {
    label: 'growth_interest_snapshots',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_interest_snapshots (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id     UUID NOT NULL,
      profile     JSONB NOT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_interest_snapshots_user',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_interest_snapshots_user
          ON mazadtn.growth_interest_snapshots(user_id, created_at)`,
  },

  // ── 7) Audit append-only ──
  {
    label: 'growth_interest_audit',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_interest_audit (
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
    label: 'idx_growth_interest_audit_action',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_interest_audit_action
          ON mazadtn.growth_interest_audit(action, created_at)`,
  },
];
