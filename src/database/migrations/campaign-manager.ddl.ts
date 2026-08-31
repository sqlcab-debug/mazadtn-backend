/**
 * Phase 2 — Campaign Manager : modèle de données ADDITIF & idempotent (schéma mazadtn,
 * sans FK dure). Distinct du squelette shadow `growth_campaigns` (G0.3) — voir ADR-011.
 * Vides et inertes tant que `growth.campaigns.enabled` est OFF. Aucune PII. Devise TND.
 */
export const CAMPAIGN_MANAGER_STATEMENTS: { label: string; sql: string }[] = [
  {
    label: 'growth_campaign_plan',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_campaign_plan (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name          VARCHAR(160) NOT NULL,
      sale_id       UUID,
      objective     VARCHAR(30) NOT NULL DEFAULT 'BIDDERS',
      status        VARCHAR(24) NOT NULL DEFAULT 'DRAFT',
      currency      VARCHAR(8) NOT NULL DEFAULT 'TND',
      total_budget_tnd NUMERIC(14,3),
      daily_budget_tnd NUMERIC(14,3),
      start_at      TIMESTAMPTZ,
      end_at        TIMESTAMPTZ,
      dry_run       BOOLEAN NOT NULL DEFAULT true,
      created_by    UUID,
      approved_by   UUID,
      approved_at   TIMESTAMPTZ,
      metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
  },
  { label: 'idx_growth_campaign_plan_status', sql: `CREATE INDEX IF NOT EXISTS idx_growth_campaign_plan_status ON mazadtn.growth_campaign_plan (status, created_at DESC)` },
  { label: 'idx_growth_campaign_plan_sale', sql: `CREATE INDEX IF NOT EXISTS idx_growth_campaign_plan_sale ON mazadtn.growth_campaign_plan (sale_id)` },
  {
    label: 'growth_campaign_plan_lot',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_campaign_plan_lot (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), plan_id UUID NOT NULL, lot_id UUID NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
  },
  { label: 'uq_growth_campaign_plan_lot', sql: `CREATE UNIQUE INDEX IF NOT EXISTS uq_growth_campaign_plan_lot ON mazadtn.growth_campaign_plan_lot (plan_id, lot_id)` },
  {
    label: 'growth_campaign_plan_creative',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_campaign_plan_creative (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), plan_id UUID NOT NULL, draft_id UUID NOT NULL,
      channel VARCHAR(20) NOT NULL, language VARCHAR(8) NOT NULL, variant VARCHAR(2),
      draft_version INTEGER NOT NULL DEFAULT 1, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
  },
  { label: 'idx_growth_campaign_plan_creative', sql: `CREATE INDEX IF NOT EXISTS idx_growth_campaign_plan_creative ON mazadtn.growth_campaign_plan_creative (plan_id)` },
  {
    label: 'growth_campaign_plan_audience',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_campaign_plan_audience (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), plan_id UUID NOT NULL,
      definition JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
  },
  {
    label: 'growth_campaign_plan_schedule',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_campaign_plan_schedule (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), plan_id UUID NOT NULL, phase VARCHAR(16) NOT NULL,
      channel VARCHAR(20), run_at TIMESTAMPTZ, skipped BOOLEAN NOT NULL DEFAULT false, reason VARCHAR(60),
      status VARCHAR(20) NOT NULL DEFAULT 'PLANNED', idempotency_key VARCHAR(80),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
  },
  { label: 'uq_growth_campaign_plan_schedule_idem', sql: `CREATE UNIQUE INDEX IF NOT EXISTS uq_growth_campaign_plan_schedule_idem ON mazadtn.growth_campaign_plan_schedule (idempotency_key) WHERE idempotency_key IS NOT NULL` },
  {
    label: 'growth_campaign_plan_execution',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_campaign_plan_execution (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), plan_id UUID NOT NULL, mode VARCHAR(16) NOT NULL DEFAULT 'DRY_RUN',
      status VARCHAR(20) NOT NULL DEFAULT 'PENDING', payload JSONB, result JSONB,
      idempotency_key VARCHAR(80), actor_id UUID, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
  },
  { label: 'idx_growth_campaign_plan_execution', sql: `CREATE INDEX IF NOT EXISTS idx_growth_campaign_plan_execution ON mazadtn.growth_campaign_plan_execution (plan_id, created_at DESC)` },
  {
    label: 'growth_campaign_plan_audit',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.growth_campaign_plan_audit (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), action VARCHAR(40) NOT NULL, plan_id UUID,
      actor_id UUID, details JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
  },
];
