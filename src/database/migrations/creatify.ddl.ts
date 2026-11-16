/**
 * MazadTN × Creatify — connecteur vidéos marketing IA (ARABIC_ONLY).
 * Table ADDITIVE & idempotente (schéma mazadtn, sans FK dure, aucune PII sensible
 * hors created_by/email opérateur). Inerte tant que CREATIFY_ENABLED=false.
 *
 * Statut applicatif (status) = enum MazadTN : PENDING | PROCESSING | COMPLETED | FAILED.
 * Statut provider brut conservé séparément (provider_status : pending|in_queue|running|failed|done).
 * Aucune génération automatique : chaque job naît d'une action admin explicite.
 */
export const CREATIFY_STATEMENTS: { label: string; sql: string }[] = [
  {
    label: 'creatify_video_jobs',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.creatify_video_jobs (
      id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      provider                 VARCHAR(24)  NOT NULL DEFAULT 'creatify',
      sale_id                  UUID,
      lot_id                   UUID,
      creatify_link_id         VARCHAR(80),
      creatify_job_id          VARCHAR(80),
      source_url               TEXT         NOT NULL,
      status                   VARCHAR(16)  NOT NULL DEFAULT 'PENDING',
      provider_status          VARCHAR(24),
      progress                 NUMERIC(5,4) NOT NULL DEFAULT 0,
      video_url                TEXT,
      preview_url              TEXT,
      editor_url               TEXT,
      failed_reason            TEXT,
      credits_used             NUMERIC(12,2),
      language                 VARCHAR(8)   NOT NULL DEFAULT 'ar',
      locale                   VARCHAR(16),
      script_arabic            TEXT         NOT NULL,
      voice_id                 VARCHAR(80),
      voice_language           VARCHAR(48),
      subtitle_language        VARCHAR(16),
      arabic_validation_passed BOOLEAN      NOT NULL DEFAULT false,
      aspect_ratio             VARCHAR(12)  NOT NULL DEFAULT '9x16',
      video_length             INTEGER      NOT NULL DEFAULT 30,
      idempotency_key          VARCHAR(120),
      poll_attempts            INTEGER      NOT NULL DEFAULT 0,
      last_synced_at           TIMESTAMPTZ,
      created_by               UUID,
      created_by_email         VARCHAR(200),
      created_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      updated_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      completed_at             TIMESTAMPTZ
    )`,
  },
  {
    label: 'idx_creatify_jobs_status',
    sql: `CREATE INDEX IF NOT EXISTS idx_creatify_jobs_status
          ON mazadtn.creatify_video_jobs(status, created_at DESC)`,
  },
  {
    label: 'idx_creatify_jobs_lot',
    sql: `CREATE INDEX IF NOT EXISTS idx_creatify_jobs_lot ON mazadtn.creatify_video_jobs(lot_id)`,
  },
  {
    label: 'idx_creatify_jobs_sale',
    sql: `CREATE INDEX IF NOT EXISTS idx_creatify_jobs_sale ON mazadtn.creatify_video_jobs(sale_id)`,
  },
  {
    // Corrélation webhook/polling : un job provider = une ligne (idempotence).
    label: 'uq_creatify_jobs_job_id',
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS uq_creatify_jobs_job_id
          ON mazadtn.creatify_video_jobs(creatify_job_id)
          WHERE creatify_job_id IS NOT NULL`,
  },
  {
    // Anti double-clic / double-soumission.
    label: 'uq_creatify_jobs_idempotency',
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS uq_creatify_jobs_idempotency
          ON mazadtn.creatify_video_jobs(idempotency_key)
          WHERE idempotency_key IS NOT NULL`,
  },
];
