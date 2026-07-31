/**
 * Sprint V4-A — Case management. Migration ADDITIVE & IDEMPOTENTE.
 * ALTER TABLE ... ADD COLUMN IF NOT EXISTS · CREATE TABLE/INDEX IF NOT EXISTS.
 * AUCUN DROP / TRUNCATE / DELETE / ALTER destructif. Aucune table métier touchée.
 * S'applique après WORKFLOW_AUDIT_STATEMENTS (les tables V2 doivent exister).
 */
export const WORKFLOW_AUDIT_V4A_STATEMENTS: { label: string; sql: string }[] = [
  // ── findings : colonnes de traitement (case management) ──
  { label: 'v4a_findings_assigned_to', sql: `ALTER TABLE mazadtn.workflow_audit_findings ADD COLUMN IF NOT EXISTS assigned_to UUID` },
  { label: 'v4a_findings_assigned_to_role', sql: `ALTER TABLE mazadtn.workflow_audit_findings ADD COLUMN IF NOT EXISTS assigned_to_role VARCHAR(30)` },
  { label: 'v4a_findings_assigned_at', sql: `ALTER TABLE mazadtn.workflow_audit_findings ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ` },
  { label: 'v4a_findings_work_started_at', sql: `ALTER TABLE mazadtn.workflow_audit_findings ADD COLUMN IF NOT EXISTS work_started_at TIMESTAMPTZ` },
  { label: 'v4a_findings_reviewed_by', sql: `ALTER TABLE mazadtn.workflow_audit_findings ADD COLUMN IF NOT EXISTS reviewed_by UUID` },
  { label: 'v4a_findings_reviewed_at', sql: `ALTER TABLE mazadtn.workflow_audit_findings ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ` },
  { label: 'v4a_findings_resolved_by', sql: `ALTER TABLE mazadtn.workflow_audit_findings ADD COLUMN IF NOT EXISTS resolved_by UUID` },
  { label: 'v4a_findings_resolved_at', sql: `ALTER TABLE mazadtn.workflow_audit_findings ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ` },
  { label: 'v4a_findings_resolution_reason', sql: `ALTER TABLE mazadtn.workflow_audit_findings ADD COLUMN IF NOT EXISTS resolution_reason TEXT` },
  { label: 'v4a_findings_dismiss_code', sql: `ALTER TABLE mazadtn.workflow_audit_findings ADD COLUMN IF NOT EXISTS dismiss_code VARCHAR(30)` },
  { label: 'v4a_findings_recheck_result', sql: `ALTER TABLE mazadtn.workflow_audit_findings ADD COLUMN IF NOT EXISTS recheck_result VARCHAR(20)` },
  { label: 'v4a_findings_updated_at', sql: `ALTER TABLE mazadtn.workflow_audit_findings ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ` },
  { label: 'v4a_findings_version', sql: `ALTER TABLE mazadtn.workflow_audit_findings ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 0` },
  { label: 'idx_wf_findings_assigned', sql: `CREATE INDEX IF NOT EXISTS idx_wf_findings_assigned ON mazadtn.workflow_audit_findings(assigned_to)` },
  { label: 'idx_wf_findings_owner', sql: `CREATE INDEX IF NOT EXISTS idx_wf_findings_owner ON mazadtn.workflow_audit_findings(owner)` },
  { label: 'idx_wf_findings_resolved', sql: `CREATE INDEX IF NOT EXISTS idx_wf_findings_resolved ON mazadtn.workflow_audit_findings(resolved_at)` },

  // ── actions : traçabilité enrichie (append-only) ──
  { label: 'v4a_actions_previous_status', sql: `ALTER TABLE mazadtn.workflow_audit_actions ADD COLUMN IF NOT EXISTS previous_status VARCHAR(30)` },
  { label: 'v4a_actions_new_status', sql: `ALTER TABLE mazadtn.workflow_audit_actions ADD COLUMN IF NOT EXISTS new_status VARCHAR(30)` },
  { label: 'v4a_actions_previous_assignee', sql: `ALTER TABLE mazadtn.workflow_audit_actions ADD COLUMN IF NOT EXISTS previous_assignee UUID` },
  { label: 'v4a_actions_new_assignee', sql: `ALTER TABLE mazadtn.workflow_audit_actions ADD COLUMN IF NOT EXISTS new_assignee UUID` },
  { label: 'v4a_actions_reason', sql: `ALTER TABLE mazadtn.workflow_audit_actions ADD COLUMN IF NOT EXISTS reason TEXT` },
  { label: 'idx_wf_actions_created', sql: `CREATE INDEX IF NOT EXISTS idx_wf_actions_created ON mazadtn.workflow_audit_actions(created_at)` },

  // ── commentaires append-only ──
  {
    label: 'workflow_audit_comments',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.workflow_audit_comments (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      finding_id  UUID NOT NULL,
      author_id   UUID,
      author_role VARCHAR(30),
      comment     TEXT NOT NULL,
      comment_type VARCHAR(20) NOT NULL DEFAULT 'INTERNAL_NOTE',
      reference   TEXT,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  { label: 'idx_wf_comments_finding', sql: `CREATE INDEX IF NOT EXISTS idx_wf_comments_finding ON mazadtn.workflow_audit_comments(finding_id, created_at)` },
];
