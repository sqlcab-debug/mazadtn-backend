import { RULE_CATALOG, autoFixAllowed } from '../../modules/workflow-audit/workflow-audit.constants';

/**
 * Sprint V2 — Moteur d'audit Workflow : modèle de données ADDITIF & idempotent.
 * 4 tables NOUVELLES (préfixe workflow_audit_*), schéma mazadtn, AUCUNE FK dure.
 * `CREATE TABLE IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS`. Seed rules `ON CONFLICT DO NOTHING`.
 * Aucune suppression, aucune modif destructive. Tables vides tant que le moteur est OFF.
 */
function s(v: string): string {
  return `'${String(v).replace(/'/g, "''")}'`;
}
function b(v: boolean): string {
  return v ? 'true' : 'false';
}

const RULE_SEED_SQL = (() => {
  const rows = RULE_CATALOG.map(
    (r) =>
      `(${s(r.code)}, ${s(r.label)}, ${s(r.description)}, ${s(r.spaces.join(','))}, ${s(r.entityType)}, ${s(r.severity)}, ${s(r.checkType)}, ${b(r.enabled)}, ${s(r.decisionStatus)}, ${s(r.owner)}, ${s(r.correctionMode)}, ${b(r.legalImpact)}, ${b(r.financialImpact)}, ${b(autoFixAllowed(r))})`,
  ).join(',\n      ');
  return `INSERT INTO mazadtn.workflow_audit_rules
      (code, label, description, space, entity_type, severity, check_type, enabled, decision_status, owner, correction_mode, legal_impact, financial_impact, auto_fix_allowed)
    VALUES\n      ${rows}
    ON CONFLICT (code) DO NOTHING`;
})();

export const WORKFLOW_AUDIT_STATEMENTS: { label: string; sql: string }[] = [
  {
    label: 'workflow_audit_runs',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.workflow_audit_runs (
      id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      scope          VARCHAR(20) NOT NULL,
      space          VARCHAR(20),
      sale_id        UUID,
      period_from    TIMESTAMPTZ,
      period_to      TIMESTAMPTZ,
      status         VARCHAR(20) NOT NULL DEFAULT 'running',
      rules_count    INTEGER NOT NULL DEFAULT 0,
      findings_count INTEGER NOT NULL DEFAULT 0,
      critical_count INTEGER NOT NULL DEFAULT 0,
      high_count     INTEGER NOT NULL DEFAULT 0,
      medium_count   INTEGER NOT NULL DEFAULT 0,
      low_count      INTEGER NOT NULL DEFAULT 0,
      degraded_rules JSONB NOT NULL DEFAULT '[]'::jsonb,
      started_by     UUID,
      started_by_role VARCHAR(30),
      started_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      completed_at   TIMESTAMPTZ,
      compute_ms     INTEGER,
      error_message  TEXT,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  { label: 'idx_wf_audit_runs_created', sql: `CREATE INDEX IF NOT EXISTS idx_wf_audit_runs_created ON mazadtn.workflow_audit_runs(created_at DESC)` },
  { label: 'idx_wf_audit_runs_sale', sql: `CREATE INDEX IF NOT EXISTS idx_wf_audit_runs_sale ON mazadtn.workflow_audit_runs(sale_id)` },

  {
    label: 'workflow_audit_findings',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.workflow_audit_findings (
      id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      run_id          UUID NOT NULL,
      rule_code       VARCHAR(20) NOT NULL,
      severity        VARCHAR(10) NOT NULL,
      space           VARCHAR(20) NOT NULL,
      entity_type     VARCHAR(20) NOT NULL,
      entity_id       VARCHAR(64) NOT NULL,
      sale_id         UUID,
      current_state   JSONB,
      expected_state  JSONB,
      explanation     TEXT NOT NULL,
      owner           VARCHAR(20) NOT NULL,
      correction_mode VARCHAR(20) NOT NULL,
      legal_impact    BOOLEAN NOT NULL DEFAULT false,
      financial_impact BOOLEAN NOT NULL DEFAULT false,
      status          VARCHAR(20) NOT NULL DEFAULT 'OPEN',
      fingerprint     VARCHAR(80) NOT NULL,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  { label: 'idx_wf_findings_run', sql: `CREATE INDEX IF NOT EXISTS idx_wf_findings_run ON mazadtn.workflow_audit_findings(run_id)` },
  { label: 'idx_wf_findings_rule', sql: `CREATE INDEX IF NOT EXISTS idx_wf_findings_rule ON mazadtn.workflow_audit_findings(rule_code)` },
  { label: 'idx_wf_findings_sev', sql: `CREATE INDEX IF NOT EXISTS idx_wf_findings_sev ON mazadtn.workflow_audit_findings(severity)` },
  { label: 'idx_wf_findings_sale', sql: `CREATE INDEX IF NOT EXISTS idx_wf_findings_sale ON mazadtn.workflow_audit_findings(sale_id)` },
  { label: 'idx_wf_findings_entity', sql: `CREATE INDEX IF NOT EXISTS idx_wf_findings_entity ON mazadtn.workflow_audit_findings(entity_type, entity_id)` },
  { label: 'idx_wf_findings_status', sql: `CREATE INDEX IF NOT EXISTS idx_wf_findings_status ON mazadtn.workflow_audit_findings(status)` },
  { label: 'idx_wf_findings_fp', sql: `CREATE INDEX IF NOT EXISTS idx_wf_findings_fp ON mazadtn.workflow_audit_findings(fingerprint)` },
  { label: 'idx_wf_findings_created', sql: `CREATE INDEX IF NOT EXISTS idx_wf_findings_created ON mazadtn.workflow_audit_findings(created_at DESC)` },

  {
    label: 'workflow_audit_rules',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.workflow_audit_rules (
      id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      code            VARCHAR(20) UNIQUE NOT NULL,
      label           VARCHAR(120) NOT NULL,
      description     TEXT,
      space           VARCHAR(60) NOT NULL,
      entity_type     VARCHAR(20) NOT NULL,
      severity        VARCHAR(10) NOT NULL,
      check_type      VARCHAR(30) NOT NULL,
      enabled         BOOLEAN NOT NULL DEFAULT false,
      decision_status VARCHAR(40) NOT NULL,
      owner           VARCHAR(20) NOT NULL,
      correction_mode VARCHAR(20) NOT NULL,
      legal_impact    BOOLEAN NOT NULL DEFAULT false,
      financial_impact BOOLEAN NOT NULL DEFAULT false,
      auto_fix_allowed BOOLEAN NOT NULL DEFAULT false,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  { label: 'workflow_audit_rules_seed', sql: RULE_SEED_SQL },

  {
    label: 'workflow_audit_actions',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.workflow_audit_actions (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      run_id      UUID,
      finding_id  UUID,
      actor_id    UUID,
      actor_role  VARCHAR(30),
      action      VARCHAR(40) NOT NULL,
      metadata    JSONB,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  { label: 'idx_wf_actions_run', sql: `CREATE INDEX IF NOT EXISTS idx_wf_actions_run ON mazadtn.workflow_audit_actions(run_id)` },
  { label: 'idx_wf_actions_finding', sql: `CREATE INDEX IF NOT EXISTS idx_wf_actions_finding ON mazadtn.workflow_audit_actions(finding_id)` },
];
