/**
 * BANKING CONFIGURATION CENTER — DDL ADDITIF & IDÉMPOTENT.
 * 100 % additif : 3 nouvelles tables indépendantes. AUCUNE FK dure vers users/sales/lots/
 * settlements/payments, AUCUNE modification de table financière historique, AUCUN seed de
 * coordonnées bancaires (jamais de config active auto). Prod synchronize=false → DDL obligatoire ici.
 */
export const BANKING_STATEMENTS: { label: string; sql: string }[] = [
  {
    label: 'banking_configurations',
    sql: `
      CREATE TABLE IF NOT EXISTS mazadtn.banking_configurations (
        id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        status                    varchar(16)  NOT NULL DEFAULT 'DRAFT',
        is_active                 boolean      NOT NULL DEFAULT false,
        beneficiary_name          varchar(200),
        bank_name                 varchar(200),
        bank_branch               varchar(200),
        iban                      varchar(60),
        bic_swift                 varchar(20),
        bank_address              varchar(300),
        country_code              varchar(2),
        currency_code             varchar(3),
        account_reference_label   varchar(120),
        account_reference_prefix  varchar(40),
        account_reference_pattern varchar(200),
        account_reference_example varchar(120),
        accounting_email          varchar(200),
        accounting_phone          varchar(60),
        payment_deadline_hours    int          NOT NULL DEFAULT 360,
        payment_instructions      text,
        proof_upload_instructions text,
        buyer_portal_instructions text,
        valid_from                timestamptz,
        valid_until               timestamptz,
        created_by_user_id        varchar(64),
        updated_by_user_id        varchar(64),
        activated_at              timestamptz,
        activated_by_user_id      varchar(64),
        version                   int          NOT NULL DEFAULT 1,
        created_at                timestamptz  NOT NULL DEFAULT now(),
        updated_at                timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT ck_banking_deadline_pos CHECK (payment_deadline_hours > 0),
        CONSTRAINT ck_banking_valid_range  CHECK (valid_until IS NULL OR valid_from IS NULL OR valid_until > valid_from),
        CONSTRAINT ck_banking_status       CHECK (status IN ('DRAFT','ACTIVE','INACTIVE','ARCHIVED'))
      )`,
  },
  {
    label: 'banking_configurations_idx_status',
    sql: `CREATE INDEX IF NOT EXISTS ix_banking_status ON mazadtn.banking_configurations(status)`,
  },
  {
    // Une seule configuration ACTIVE à la fois (index unique partiel).
    label: 'banking_configurations_single_active',
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS ux_banking_single_active
            ON mazadtn.banking_configurations(status) WHERE status = 'ACTIVE'`,
  },
  {
    // SOFT-DELETE (suppression LOGIQUE, jamais physique). Colonnes additives nullables.
    label: 'banking_configurations_soft_delete_cols',
    sql: `ALTER TABLE mazadtn.banking_configurations
            ADD COLUMN IF NOT EXISTS deleted_at       timestamptz,
            ADD COLUMN IF NOT EXISTS deleted_by_user_id varchar(64),
            ADD COLUMN IF NOT EXISTS deletion_reason  varchar(500)`,
  },
  {
    // Index partiel « corbeille » (peu de lignes ; accélère la vue supprimées).
    label: 'banking_configurations_deleted_idx',
    sql: `CREATE INDEX IF NOT EXISTS ix_banking_deleted
            ON mazadtn.banking_configurations(deleted_at) WHERE deleted_at IS NOT NULL`,
  },
  {
    label: 'banking_configuration_audits',
    sql: `
      CREATE TABLE IF NOT EXISTS mazadtn.banking_configuration_audits (
        id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        banking_configuration_id  uuid,
        action                    varchar(40)  NOT NULL,
        changed_fields            text,
        previous_values           text,
        new_values                text,
        actor_user_id             varchar(64),
        actor_role                varchar(40),
        actor_ip                  varchar(64),
        actor_user_agent          varchar(300),
        correlation_id            varchar(64),
        reason                    varchar(300),
        created_at                timestamptz  NOT NULL DEFAULT now()
      )`,
  },
  {
    label: 'banking_configuration_audits_idx',
    sql: `CREATE INDEX IF NOT EXISTS ix_banking_audit_config ON mazadtn.banking_configuration_audits(banking_configuration_id)`,
  },
  {
    label: 'payment_banking_snapshots',
    sql: `
      CREATE TABLE IF NOT EXISTS mazadtn.payment_banking_snapshots (
        id                              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        payment_id                      uuid         NOT NULL,
        settlement_id                   varchar(64),
        lot_id                          varchar(64),
        banking_configuration_id        uuid         NOT NULL,
        banking_configuration_version   int          NOT NULL,
        beneficiary_name                varchar(200) NOT NULL,
        bank_name                       varchar(200) NOT NULL,
        bank_branch                     varchar(200),
        iban                            varchar(60)  NOT NULL,
        bic_swift                       varchar(20),
        bank_address                    varchar(300),
        country_code                    varchar(2),
        currency_code                   varchar(3),
        account_reference               varchar(120) NOT NULL,
        accounting_email                varchar(200),
        accounting_phone                varchar(60),
        payment_deadline_hours          int,
        payment_due_at                  timestamptz,
        payment_instructions            text,
        proof_upload_instructions       text,
        created_at                      timestamptz  NOT NULL DEFAULT now()
      )`,
  },
  {
    label: 'payment_banking_snapshots_unique_payment',
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS ux_pbs_payment ON mazadtn.payment_banking_snapshots(payment_id)`,
  },
  {
    label: 'payment_banking_snapshots_idx_lot',
    sql: `CREATE INDEX IF NOT EXISTS ix_pbs_lot ON mazadtn.payment_banking_snapshots(lot_id)`,
  },
  {
    label: 'banking_notification_outbox',
    sql: `
      CREATE TABLE IF NOT EXISTS mazadtn.banking_notification_outbox (
        id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        payment_id       uuid         NOT NULL,
        lot_id           varchar(64),
        winner_user_id   varchar(64),
        event_type       varchar(40)  NOT NULL DEFAULT 'winner_banking_email',
        status           varchar(16)  NOT NULL DEFAULT 'PENDING',
        attempt_count    int          NOT NULL DEFAULT 0,
        max_attempts     int          NOT NULL DEFAULT 8,
        next_attempt_at  timestamptz,
        last_attempt_at  timestamptz,
        last_error_code  varchar(60),
        correlation_id   varchar(64),
        processed_at     timestamptz,
        version          int          NOT NULL DEFAULT 1,
        created_at       timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT ck_banking_outbox_status CHECK (status IN ('PENDING','PROCESSING','RETRY','COMPLETED','FAILED','CANCELLED'))
      )`,
  },
  {
    // Idempotence : 1 notification par (payment, type).
    label: 'banking_notification_outbox_unique',
    sql: `CREATE UNIQUE INDEX IF NOT EXISTS ux_banking_outbox_payment_event
            ON mazadtn.banking_notification_outbox(payment_id, event_type)`,
  },
  {
    label: 'banking_notification_outbox_idx_claim',
    sql: `CREATE INDEX IF NOT EXISTS ix_banking_outbox_claim
            ON mazadtn.banking_notification_outbox(status, next_attempt_at)`,
  },
];
