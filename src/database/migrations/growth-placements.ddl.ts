import { DEFAULT_PLACEMENTS } from '../../modules/growth-placements/growth-placements.constants';

/**
 * Sprint G2.1 — Placement Engine : modèle de données ADDITIF & idempotent.
 * 5 tables (préfixe growth_placement(s)_*), schéma mazadtn, AUCUNE FK dure.
 * `CREATE TABLE IF NOT EXISTS`. Vides tant que OFF. SHADOW. Placements par défaut seedés.
 */

function sqlStr(s: string): string {
  return `'${String(s).replace(/'/g, "''")}'`;
}

const SEED_SQL = (() => {
  const rows = DEFAULT_PLACEMENTS.map(
    (p) => `(${sqlStr(p.key)}, ${sqlStr(p.name)}, ${sqlStr(p.scope)}, ${sqlStr(p.content_type)}, ${p.size}, ${p.priority}, ${sqlStr(p.feature_key)}, ${sqlStr(p.fallback)})`,
  ).join(',\n      ');
  return `INSERT INTO mazadtn.growth_placements (key, name, scope, content_type, size, priority, feature_key, fallback)
    VALUES\n      ${rows}
    ON CONFLICT (key) DO NOTHING`;
})();

export const GROWTH_PLACEMENTS_STATEMENTS: { label: string; sql: string }[] = [
  // ── 1) Placements (définitions) ──
  {
    label: 'growth_placements',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_placements (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      key           VARCHAR(60) NOT NULL UNIQUE,
      name          VARCHAR(160) NOT NULL,
      scope         VARCHAR(30) NOT NULL,
      content_type  VARCHAR(20) NOT NULL DEFAULT 'lots',
      size          SMALLINT NOT NULL DEFAULT 8,
      priority      SMALLINT NOT NULL DEFAULT 100,
      feature_key   VARCHAR(80) NOT NULL,
      fallback      VARCHAR(30) NOT NULL DEFAULT 'catalog',
      enabled       BOOLEAN NOT NULL DEFAULT true,
      shadow        BOOLEAN NOT NULL DEFAULT true,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  { label: 'growth_placements_seed', sql: SEED_SQL },

  // ── 2) Slots résolus (snapshot shadow des items d'un placement) ──
  {
    label: 'growth_placement_slots',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_placement_slots (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      placement_key VARCHAR(60) NOT NULL,
      subject_key   VARCHAR(120),
      position      SMALLINT NOT NULL DEFAULT 0,
      item_type     VARCHAR(20) NOT NULL DEFAULT 'lot',
      item_id       UUID,
      score         SMALLINT,
      source        VARCHAR(30),
      shadow        BOOLEAN NOT NULL DEFAULT true,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_placement_slots',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_placement_slots
          ON mazadtn.growth_placement_slots(placement_key, created_at)`,
  },

  // ── 3) Règles de variation (BONUS : segment/langue/appareil/campagne/expérience/saison) ──
  {
    label: 'growth_placement_rules',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_placement_rules (
      id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      placement_key       VARCHAR(60) NOT NULL,
      dimension           VARCHAR(20) NOT NULL,
      match_value         VARCHAR(120) NOT NULL,
      size_override       SMALLINT,
      content_type_override VARCHAR(20),
      feature_key_override  VARCHAR(80),
      fallback_override   VARCHAR(30),
      priority            SMALLINT NOT NULL DEFAULT 100,
      active              BOOLEAN NOT NULL DEFAULT true,
      config              JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_placement_rules',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_placement_rules
          ON mazadtn.growth_placement_rules(placement_key, dimension, active)`,
  },

  // ── 4) Historique des résolutions ──
  {
    label: 'growth_placement_history',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_placement_history (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      placement_key VARCHAR(60) NOT NULL,
      subject_key   VARCHAR(120),
      decision      VARCHAR(20) NOT NULL,
      variant       VARCHAR(40),
      item_count    SMALLINT NOT NULL DEFAULT 0,
      source        VARCHAR(30),
      compute_ms    INTEGER,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_placement_history',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_placement_history
          ON mazadtn.growth_placement_history(placement_key, created_at)`,
  },

  // ── 5) Audit ──
  {
    label: 'growth_placement_audit',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_placement_audit (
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
    label: 'idx_growth_placement_audit',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_placement_audit
          ON mazadtn.growth_placement_audit(action, created_at)`,
  },

  // ── (G2.2) Télémétrie du placement homepage (impression/clic/scroll/visibilité) ──
  {
    label: 'growth_placement_telemetry',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_placement_telemetry (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      placement_key VARCHAR(60) NOT NULL,
      subject_key   VARCHAR(120),
      event_type    VARCHAR(20) NOT NULL,
      variant       VARCHAR(40),
      item_id       UUID,
      position      SMALLINT,
      dwell_ms      INTEGER,
      latency_ms    INTEGER,
      shadow        BOOLEAN NOT NULL DEFAULT true,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_growth_placement_telemetry',
    sql: `CREATE INDEX IF NOT EXISTS idx_growth_placement_telemetry
          ON mazadtn.growth_placement_telemetry(placement_key, event_type, created_at)`,
  },

  // ── (G2.2) Canary : expérience homepage_recommended en DRAFT, rollout 0 % (inerte) ──
  {
    label: 'seed_experiment_homepage_recommended',
    sql: `INSERT INTO mazadtn.growth_experiments (key, name, description, feature_key, status, traffic_percent, default_variant)
          VALUES ('homepage_recommended', 'Homepage — Recommandé (canary)',
                  'Canary du placement homepage.recommended. DRAFT / 0 %. Aucune activation.',
                  'homepage_recommended', 'draft', 0, 'control')
          ON CONFLICT (key) DO NOTHING`,
  },
  {
    label: 'seed_experiment_homepage_recommended_variants',
    sql: `INSERT INTO mazadtn.growth_experiment_variants (experiment_id, key, name, weight, is_control)
          SELECT e.id, v.key, v.name, v.weight, v.is_control
          FROM mazadtn.growth_experiments e
          CROSS JOIN (VALUES ('control','Control',50,true),('treatment','Recommandations',50,false)) AS v(key,name,weight,is_control)
          WHERE e.key = 'homepage_recommended'
          ON CONFLICT (experiment_id, key) DO NOTHING`,
  },
  {
    label: 'seed_experiment_homepage_recommended_audience',
    sql: `INSERT INTO mazadtn.growth_experiment_audiences (experiment_id, audience_type, config)
          SELECT e.id, 'all', '{}'::jsonb FROM mazadtn.growth_experiments e
          WHERE e.key = 'homepage_recommended'
            AND NOT EXISTS (SELECT 1 FROM mazadtn.growth_experiment_audiences a WHERE a.experiment_id = e.id AND a.audience_type = 'all')`,
  },

  // ── (G2.3) Expérience ISOLÉE pour le rollback drill. feature_key 'readiness_drill' n'est
  // référencée par AUCUN placement → activer/rollback n'affecte AUCUN utilisateur. ──
  {
    label: 'seed_experiment_readiness_drill',
    sql: `INSERT INTO mazadtn.growth_experiments (key, name, description, feature_key, status, traffic_percent, default_variant)
          VALUES ('readiness_drill', 'Readiness — Rollback Drill',
                  'Expérience isolée pour l''exercice de rollback chronométré (Phase 8). N''affecte aucun placement.',
                  'readiness_drill', 'draft', 0, 'control')
          ON CONFLICT (key) DO NOTHING`,
  },
  {
    label: 'seed_experiment_readiness_drill_variants',
    sql: `INSERT INTO mazadtn.growth_experiment_variants (experiment_id, key, name, weight, is_control)
          SELECT e.id, v.key, v.name, v.weight, v.is_control
          FROM mazadtn.growth_experiments e
          CROSS JOIN (VALUES ('control','Control',50,true),('treatment','Treatment',50,false)) AS v(key,name,weight,is_control)
          WHERE e.key = 'readiness_drill'
          ON CONFLICT (experiment_id, key) DO NOTHING`,
  },
];
