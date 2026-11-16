/**
 * Gardien d'exploitation — capture des erreurs backend (5xx / exceptions non gérées).
 *
 * Table ADDITIVE & idempotente (schéma mazadtn, sans FK dure, aucune PII sensible :
 * on ne stocke que méthode/route/classe d'exception/message/stack, pas de corps de
 * requête ni d'identité utilisateur). INERTE tant que OPS_ERROR_WATCHER_ENABLED=false
 * (aucune ligne n'est écrite). Déduplication par `fingerprint` (contrainte unique) :
 * une erreur récurrente incrémente `occurrences` au lieu de créer des doublons.
 * À la 1re occurrence d'une empreinte, le service crée UN ticket support système
 * (support_ticket_id / support_ticket_number renseignés), jamais recréé ensuite.
 */
export const OPS_ERROR_WATCHER_STATEMENTS: { label: string; sql: string }[] = [
  {
    label: 'ops_error_events',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.ops_error_events (
      id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      fingerprint           VARCHAR(64)  NOT NULL,
      severity              VARCHAR(12)  NOT NULL DEFAULT 'error',
      http_status           INTEGER,
      method                VARCHAR(10),
      route                 TEXT,
      path                  TEXT,
      exception_name        VARCHAR(180),
      message               TEXT,
      stack_sample          TEXT,
      occurrences           INTEGER      NOT NULL DEFAULT 1,
      first_seen_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      last_seen_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      acknowledged_at       TIMESTAMPTZ,
      acknowledged_by       VARCHAR(200),
      support_ticket_id     UUID,
      support_ticket_number VARCHAR(40),
      created_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      updated_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    )`,
  },
  {
    // Déduplication : une empreinte = une ligne (upsert ON CONFLICT).
    label: 'uq_ops_error_fingerprint',
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS uq_ops_error_fingerprint
          ON mazadtn.ops_error_events(fingerprint)`,
  },
  {
    label: 'idx_ops_error_last_seen',
    sql: `CREATE INDEX IF NOT EXISTS idx_ops_error_last_seen
          ON mazadtn.ops_error_events(last_seen_at DESC)`,
  },
  {
    // File des erreurs non acquittées (vue par défaut du cockpit Exploitation).
    label: 'idx_ops_error_open',
    sql: `CREATE INDEX IF NOT EXISTS idx_ops_error_open
          ON mazadtn.ops_error_events(last_seen_at DESC)
          WHERE acknowledged_at IS NULL`,
  },
];
