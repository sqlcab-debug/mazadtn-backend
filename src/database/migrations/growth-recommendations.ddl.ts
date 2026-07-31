import { DEFAULT_RECO_WEIGHTS } from '../../modules/growth-recommendations/growth-recommendations.constants';

/**
 * Sprint G1.2B — Recommendation Core : modèle de données ADDITIF & idempotent.
 *
 * 7 tables NOUVELLES et INDÉPENDANTES (préfixe growth_recommendation_*, schéma mazadtn,
 * AUCUNE FK dure vers le métier). `CREATE TABLE IF NOT EXISTS`. Tables vides tant que le
 * moteur est OFF (défaut). SHADOW only. Poids SEEDÉS (configurables ensuite).
 */

function sqlStr(s: string): string {
  return `'${String(s).replace(/'/g, "''")}'`;
}

const WEIGHT_SEED_SQL = (() => {
  const rows = DEFAULT_RECO_WEIGHTS.map(
    (w) => `('${w.key}', ${w.weight}, '${w.category}', ${sqlStr(w.description)})`,
  ).join(',\n      ');
  return `INSERT INTO mazadtn.growth_recommendation_weights (key, weight, category, description)
    VALUES\n      ${rows}
    ON CONFLICT (key) DO NOTHING`;
})();

export const GROWTH_RECOMMENDATIONS_STATEMENTS: { label: string; sql: string }[] = [
  // ── 1) Profils de recommandation (méta par utilisateur) ──
  {
    label: 'growth_recommendation_profiles',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_recommendation_profiles (
      user_id        UUID PRIMARY KEY,
      last_scope     VARCHAR(12),
      result_count   INTEGER NOT NULL DEFAULT 0,
      avg_score      NUMERIC(6,2),
      last_compute_ms INTEGER,
      computed_at    TIMESTAMPTZ,
      shadow         BOOLEAN NOT NULL DEFAULT true,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },

  // ── 2) Scores de recommandation (user × lot) ──
  {
    label: 'growth_recommendation_scores',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_recommendation_scores (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id      UUID NOT NULL,
      lot_id       UUID NOT NULL,
      sale_id      UUID,
      score        SMALLINT NOT NULL DEFAULT 0,
      explanation  JSONB NOT NULL DEFAULT '[]'::jsonb,
      scope        VARCHAR(12) NOT NULL DEFAULT 'lots',
      computed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'uq_growth_recommendation_scores',
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS uq_growth_recommendation_scores
          ON mazadtn.growth_recommendation_scores(user_id, lot_id)`,
  },
  {
    label: 'idx_growth_recommendation_scores_user',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_recommendation_scores_user
          ON mazadtn.growth_recommendation_scores(user_id, score)`,
  },

  // ── 3) Historique des recommandations calculées ──
  {
    label: 'growth_recommendation_history',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_recommendation_history (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id     UUID NOT NULL,
      scope       VARCHAR(12) NOT NULL DEFAULT 'lots',
      result_count INTEGER NOT NULL DEFAULT 0,
      top_score   SMALLINT,
      compute_ms  INTEGER,
      reason      VARCHAR(30),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_recommendation_history_user',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_recommendation_history_user
          ON mazadtn.growth_recommendation_history(user_id, created_at)`,
  },

  // ── 4) Cache interne (TTL + invalidation + warm-up) ──
  {
    label: 'growth_recommendation_cache',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_recommendation_cache (
      user_id     UUID NOT NULL,
      scope       VARCHAR(12) NOT NULL DEFAULT 'lots',
      payload     JSONB NOT NULL,
      hits        INTEGER NOT NULL DEFAULT 0,
      computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at  TIMESTAMPTZ NOT NULL,
      PRIMARY KEY (user_id, scope)
    )`,
  },
  {
    label: 'idx_growth_recommendation_cache_exp',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_recommendation_cache_exp
          ON mazadtn.growth_recommendation_cache(expires_at)`,
  },

  // ── 5) Audit append-only ──
  {
    label: 'growth_recommendation_audit',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_recommendation_audit (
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
    label: 'idx_growth_recommendation_audit_action',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_recommendation_audit_action
          ON mazadtn.growth_recommendation_audit(action, created_at)`,
  },

  // ── 6) Poids / paramètres configurables ──
  {
    label: 'growth_recommendation_weights',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_recommendation_weights (
      key         VARCHAR(80) PRIMARY KEY,
      weight      NUMERIC(12,4) NOT NULL DEFAULT 0,
      category    VARCHAR(30),
      description TEXT,
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  { label: 'growth_recommendation_weights_seed', sql: WEIGHT_SEED_SQL },

  // ── 7) Snapshots (reproductibilité / replay) ──
  {
    label: 'growth_recommendation_snapshots',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_recommendation_snapshots (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id     UUID NOT NULL,
      scope       VARCHAR(12) NOT NULL DEFAULT 'lots',
      payload     JSONB NOT NULL,
      reason      VARCHAR(30),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_recommendation_snapshots_user',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_recommendation_snapshots_user
          ON mazadtn.growth_recommendation_snapshots(user_id, created_at)`,
  },
];
