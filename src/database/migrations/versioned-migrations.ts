import { VersionedMigration } from './migration-runner';

/**
 * P0-2 — Registre des migrations VERSIONNÉES (up/down).
 *
 * Cadre destiné aux NOUVELLES migrations uniquement. Les 33 blocs legacy de
 * migrations.service.ts restent inchangés (leur réécriture = P1).
 *
 * Règles :
 *  - `up`   : additif & idempotent (CREATE ... IF NOT EXISTS, ADD COLUMN IF NOT EXISTS).
 *  - `down` : rollback CONTRÔLÉ uniquement (jamais exécuté automatiquement au boot).
 *  - `id`   : identifiant unique stable (ex. '2026-06-05-exemple') — sert de clé
 *             d'idempotence dans schema_migrations (skip si déjà appliquée).
 *
 * F1.3 — Support Client (Incrément 1) : 1ère migration versionnée réelle.
 */
export const VERSIONED_MIGRATIONS: VersionedMigration[] = [
  {
    // F1.3 — Module Support Client. 100 % ADDITIF : deux nouvelles tables, aucune
    // FK vers le métier (sale/lot/user en uuid simple). up() idempotent.
    id: '2026-06-13-f13-support-tickets',
    up: `
      CREATE TABLE IF NOT EXISTS mazadtn.support_tickets (
        id                UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
        ticket_number     VARCHAR(30)   NOT NULL,
        subject           VARCHAR(200)  NOT NULL,
        description       TEXT          NOT NULL,
        category          VARCHAR(40)   NOT NULL DEFAULT 'other',
        priority          VARCHAR(20)   NOT NULL DEFAULT 'normal',
        status            VARCHAR(30)   NOT NULL DEFAULT 'open',
        requester_id      UUID,
        requester_role    VARCHAR(20)   NOT NULL,
        requester_name    VARCHAR(150),
        requester_email   VARCHAR(190),
        assigned_to_id    UUID,
        assigned_to_name  VARCHAR(150),
        related_sale_id   UUID,
        related_lot_id    UUID,
        resolved_at       TIMESTAMPTZ,
        closed_at         TIMESTAMPTZ,
        created_at        TIMESTAMP     NOT NULL DEFAULT NOW(),
        updated_at        TIMESTAMP     DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_support_tickets_number ON mazadtn.support_tickets(ticket_number);
      CREATE INDEX IF NOT EXISTS idx_support_tickets_status    ON mazadtn.support_tickets(status);
      CREATE INDEX IF NOT EXISTS idx_support_tickets_requester ON mazadtn.support_tickets(requester_id);
      CREATE INDEX IF NOT EXISTS idx_support_tickets_assigned  ON mazadtn.support_tickets(assigned_to_id);
      CREATE INDEX IF NOT EXISTS idx_support_tickets_created   ON mazadtn.support_tickets(created_at DESC);

      CREATE TABLE IF NOT EXISTS mazadtn.support_ticket_messages (
        id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
        ticket_id    UUID         NOT NULL REFERENCES mazadtn.support_tickets(id) ON DELETE CASCADE,
        author_id    UUID,
        author_role  VARCHAR(20)  NOT NULL,
        author_name  VARCHAR(150),
        body         TEXT         NOT NULL,
        is_internal  BOOLEAN      NOT NULL DEFAULT FALSE,
        created_at   TIMESTAMP    NOT NULL DEFAULT NOW(),
        updated_at   TIMESTAMP    DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_support_messages_ticket ON mazadtn.support_ticket_messages(ticket_id);
    `,
    // Rollback CONTRÔLÉ (jamais exécuté au boot). Réversible : drop des 2 tables.
    down: `
      DROP TABLE IF EXISTS mazadtn.support_ticket_messages;
      DROP TABLE IF EXISTS mazadtn.support_tickets;
    `,
  },
  {
    // F1.2D — Contrôle Fraude. 100 % ADDITIF : 2 nouvelles tables, aucune FK vers
    // le métier (user/sale/lot/bid/payment en uuid simples). up() idempotent.
    id: '2026-06-13-f12d-fraud-control',
    up: `
      CREATE TABLE IF NOT EXISTS mazadtn.fraud_alerts (
        id                UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
        alert_type        VARCHAR(40)   NOT NULL,
        severity          VARCHAR(20)   NOT NULL DEFAULT 'medium',
        status            VARCHAR(20)   NOT NULL DEFAULT 'open',
        user_id           UUID,
        seller_id         UUID,
        buyer_id          UUID,
        sale_id           UUID,
        lot_id            UUID,
        bid_id            UUID,
        payment_id        UUID,
        title             VARCHAR(200)  NOT NULL,
        description       TEXT,
        evidence_json     JSONB,
        dedupe_key        VARCHAR(200),
        source            VARCHAR(20)   NOT NULL DEFAULT 'engine',
        assigned_to       UUID,
        assigned_to_name  VARCHAR(150),
        resolved_by       UUID,
        resolved_by_name  VARCHAR(150),
        resolved_at       TIMESTAMPTZ,
        created_at        TIMESTAMP     NOT NULL DEFAULT NOW(),
        updated_at        TIMESTAMP     DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_fraud_alerts_dedupe ON mazadtn.fraud_alerts(dedupe_key) WHERE dedupe_key IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_fraud_alerts_status   ON mazadtn.fraud_alerts(status);
      CREATE INDEX IF NOT EXISTS idx_fraud_alerts_severity ON mazadtn.fraud_alerts(severity);
      CREATE INDEX IF NOT EXISTS idx_fraud_alerts_type     ON mazadtn.fraud_alerts(alert_type);
      CREATE INDEX IF NOT EXISTS idx_fraud_alerts_user     ON mazadtn.fraud_alerts(user_id);
      CREATE INDEX IF NOT EXISTS idx_fraud_alerts_created  ON mazadtn.fraud_alerts(created_at DESC);

      CREATE TABLE IF NOT EXISTS mazadtn.fraud_alert_events (
        id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
        alert_id     UUID         NOT NULL REFERENCES mazadtn.fraud_alerts(id) ON DELETE CASCADE,
        event_type   VARCHAR(20)  NOT NULL,
        actor_id     UUID,
        actor_role   VARCHAR(20),
        actor_name   VARCHAR(150),
        body         TEXT,
        from_status  VARCHAR(20),
        to_status    VARCHAR(20),
        created_at   TIMESTAMP    NOT NULL DEFAULT NOW(),
        updated_at   TIMESTAMP    DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_fraud_alert_events_alert ON mazadtn.fraud_alert_events(alert_id);
    `,
    down: `
      DROP TABLE IF EXISTS mazadtn.fraud_alert_events;
      DROP TABLE IF EXISTS mazadtn.fraud_alerts;
    `,
  },
  {
    // F1.3 multi-espaces — extension ADDITIVE du module support : nouvelles colonnes
    // (type, assigned_role, payment_id, legal_document_id, message_type) + table
    // support_notifications. ADD COLUMN IF NOT EXISTS → idempotent, n'altère rien.
    id: '2026-06-14-f13-support-multispace',
    up: `
      ALTER TABLE mazadtn.support_tickets ADD COLUMN IF NOT EXISTS type              VARCHAR(40) NOT NULL DEFAULT 'autre';
      ALTER TABLE mazadtn.support_tickets ADD COLUMN IF NOT EXISTS assigned_role     VARCHAR(20);
      ALTER TABLE mazadtn.support_tickets ADD COLUMN IF NOT EXISTS payment_id        UUID;
      ALTER TABLE mazadtn.support_tickets ADD COLUMN IF NOT EXISTS legal_document_id UUID;
      CREATE INDEX IF NOT EXISTS idx_support_tickets_sale ON mazadtn.support_tickets(related_sale_id);
      CREATE INDEX IF NOT EXISTS idx_support_tickets_type ON mazadtn.support_tickets(type);

      ALTER TABLE mazadtn.support_ticket_messages ADD COLUMN IF NOT EXISTS message_type VARCHAR(20) NOT NULL DEFAULT 'public';
      -- back-fill cohérent : les notes internes existantes deviennent INTERNAL_NOTE.
      UPDATE mazadtn.support_ticket_messages SET message_type = 'internal_note' WHERE is_internal = true AND message_type = 'public';

      CREATE TABLE IF NOT EXISTS mazadtn.support_notifications (
        id          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id     UUID         NOT NULL,
        ticket_id   UUID,
        event_type  VARCHAR(30)  NOT NULL,
        title       VARCHAR(200) NOT NULL,
        body        TEXT,
        is_read     BOOLEAN      NOT NULL DEFAULT FALSE,
        created_at  TIMESTAMP    NOT NULL DEFAULT NOW(),
        updated_at  TIMESTAMP    DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_support_notif_user   ON mazadtn.support_notifications(user_id);
      CREATE INDEX IF NOT EXISTS idx_support_notif_unread ON mazadtn.support_notifications(user_id, is_read);
    `,
    // Réversible : drop notifications + colonnes ajoutées (les données support Inc 1 restent intactes).
    down: `
      DROP TABLE IF EXISTS mazadtn.support_notifications;
      ALTER TABLE mazadtn.support_ticket_messages DROP COLUMN IF EXISTS message_type;
      ALTER TABLE mazadtn.support_tickets DROP COLUMN IF EXISTS legal_document_id;
      ALTER TABLE mazadtn.support_tickets DROP COLUMN IF EXISTS payment_id;
      ALTER TABLE mazadtn.support_tickets DROP COLUMN IF EXISTS assigned_role;
      ALTER TABLE mazadtn.support_tickets DROP COLUMN IF EXISTS type;
    `,
  },
  {
    // F1.4a Premium — pièces jointes S3 + SLA + colonnes additives. 100 % ADDITIF idempotent.
    id: '2026-06-14-f14a-premium',
    up: `
      CREATE TABLE IF NOT EXISTS mazadtn.support_attachments (
        id                UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
        ticket_id         UUID         NOT NULL,
        message_id        UUID,
        uploaded_by       UUID,
        uploaded_by_role  VARCHAR(20),
        filename          VARCHAR(255) NOT NULL,
        original_filename VARCHAR(255) NOT NULL,
        mime_type         VARCHAR(100) NOT NULL,
        size              INTEGER      NOT NULL,
        storage_key       VARCHAR(400) NOT NULL,
        checksum          VARCHAR(64),
        created_at        TIMESTAMP    NOT NULL DEFAULT NOW(),
        updated_at        TIMESTAMP    DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_support_attachments_ticket ON mazadtn.support_attachments(ticket_id);

      CREATE TABLE IF NOT EXISTS mazadtn.support_sla (
        id                      UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        priority                VARCHAR(20) NOT NULL,
        response_delay_hours    INTEGER     NOT NULL,
        resolution_delay_hours  INTEGER     NOT NULL,
        created_at              TIMESTAMP   NOT NULL DEFAULT NOW(),
        updated_at              TIMESTAMP   DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_support_sla_priority ON mazadtn.support_sla(priority);
      INSERT INTO mazadtn.support_sla (priority, response_delay_hours, resolution_delay_hours)
        VALUES ('critical',4,24),('high',24,72),('normal',72,168),('low',168,720)
        ON CONFLICT (priority) DO NOTHING;

      ALTER TABLE mazadtn.support_tickets ADD COLUMN IF NOT EXISTS due_at            TIMESTAMPTZ;
      ALTER TABLE mazadtn.support_tickets ADD COLUMN IF NOT EXISTS first_response_at TIMESTAMPTZ;
      ALTER TABLE mazadtn.support_tickets ADD COLUMN IF NOT EXISTS breached_at       TIMESTAMPTZ;
      ALTER TABLE mazadtn.support_ticket_messages ADD COLUMN IF NOT EXISTS author_matricule VARCHAR(100);
    `,
    down: `
      ALTER TABLE mazadtn.support_ticket_messages DROP COLUMN IF EXISTS author_matricule;
      ALTER TABLE mazadtn.support_tickets DROP COLUMN IF EXISTS breached_at;
      ALTER TABLE mazadtn.support_tickets DROP COLUMN IF EXISTS first_response_at;
      ALTER TABLE mazadtn.support_tickets DROP COLUMN IF EXISTS due_at;
      DROP TABLE IF EXISTS mazadtn.support_sla;
      DROP TABLE IF EXISTS mazadtn.support_attachments;
    `,
  },
  {
    // CRM Admin MVP. 100 % ADDITIF : 1 table propre, AUCUNE FK vers le métier
    // (user_id en uuid simple). up() idempotent.
    id: '2026-06-15-crm-client-profiles',
    up: `
      CREATE TABLE IF NOT EXISTS mazadtn.crm_client_profiles (
        id                       UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id                  UUID          NOT NULL,
        profile_type             VARCHAR(10)   NOT NULL DEFAULT 'BUYER',
        crm_reference            VARCHAR(40)   NOT NULL,
        customer_status          VARCHAR(20)   NOT NULL DEFAULT 'PROSPECT',
        status_manual            BOOLEAN       NOT NULL DEFAULT FALSE,
        risk_level               VARCHAR(8)    NOT NULL DEFAULT 'LOW',
        loyalty_score            INTEGER       NOT NULL DEFAULT 0,
        trust_score              INTEGER       NOT NULL DEFAULT 0,
        total_purchases          NUMERIC(18,3) NOT NULL DEFAULT 0,
        total_sales              NUMERIC(18,3) NOT NULL DEFAULT 0,
        total_bids               INTEGER       NOT NULL DEFAULT 0,
        total_won_lots           INTEGER       NOT NULL DEFAULT 0,
        total_spent              NUMERIC(18,3) NOT NULL DEFAULT 0,
        total_revenue_generated  NUMERIC(18,3) NOT NULL DEFAULT 0,
        late_payments_count      INTEGER       NOT NULL DEFAULT 0,
        disputes_count           INTEGER       NOT NULL DEFAULT 0,
        notes_admin              TEXT,
        tags                     JSONB,
        is_blacklisted           BOOLEAN       NOT NULL DEFAULT FALSE,
        blacklist_reason         TEXT,
        last_activity_at         TIMESTAMPTZ,
        created_at               TIMESTAMP     NOT NULL DEFAULT NOW(),
        updated_at               TIMESTAMP     DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_profiles_user      ON mazadtn.crm_client_profiles(user_id);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_profiles_reference ON mazadtn.crm_client_profiles(crm_reference);
      CREATE INDEX IF NOT EXISTS idx_crm_profiles_status        ON mazadtn.crm_client_profiles(customer_status);
      CREATE INDEX IF NOT EXISTS idx_crm_profiles_risk          ON mazadtn.crm_client_profiles(risk_level);
      CREATE INDEX IF NOT EXISTS idx_crm_profiles_loyalty       ON mazadtn.crm_client_profiles(loyalty_score DESC);
      CREATE INDEX IF NOT EXISTS idx_crm_profiles_trust         ON mazadtn.crm_client_profiles(trust_score DESC);
      CREATE INDEX IF NOT EXISTS idx_crm_profiles_last_activity ON mazadtn.crm_client_profiles(last_activity_at DESC);
      CREATE INDEX IF NOT EXISTS idx_crm_profiles_created       ON mazadtn.crm_client_profiles(created_at DESC);

      -- Notes CRM (historique chronologique d'interactions). FK interne au CRM.
      CREATE TABLE IF NOT EXISTS mazadtn.crm_notes (
        id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
        profile_id   UUID         NOT NULL REFERENCES mazadtn.crm_client_profiles(id) ON DELETE CASCADE,
        type         VARCHAR(30)  NOT NULL DEFAULT 'autre',
        comment      TEXT         NOT NULL,
        author_id    UUID,
        author_name  VARCHAR(150),
        created_at   TIMESTAMP    NOT NULL DEFAULT NOW(),
        updated_at   TIMESTAMP    DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_crm_notes_profile ON mazadtn.crm_notes(profile_id);
      CREATE INDEX IF NOT EXISTS idx_crm_notes_created ON mazadtn.crm_notes(created_at DESC);

      -- Relances CRM (tâches de suivi). FK interne au CRM.
      CREATE TABLE IF NOT EXISTS mazadtn.crm_relances (
        id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
        profile_id      UUID         NOT NULL REFERENCES mazadtn.crm_client_profiles(id) ON DELETE CASCADE,
        subject         VARCHAR(200) NOT NULL,
        due_at          TIMESTAMPTZ,
        priority        VARCHAR(10)  NOT NULL DEFAULT 'normal',
        status          VARCHAR(15)  NOT NULL DEFAULT 'todo',
        created_by_id   UUID,
        created_by_name VARCHAR(150),
        created_at      TIMESTAMP    NOT NULL DEFAULT NOW(),
        updated_at      TIMESTAMP    DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_crm_relances_profile ON mazadtn.crm_relances(profile_id);
      CREATE INDEX IF NOT EXISTS idx_crm_relances_status  ON mazadtn.crm_relances(status);
      CREATE INDEX IF NOT EXISTS idx_crm_relances_due     ON mazadtn.crm_relances(due_at);
    `,
    down: `
      DROP TABLE IF EXISTS mazadtn.crm_relances;
      DROP TABLE IF EXISTS mazadtn.crm_notes;
      DROP TABLE IF EXISTS mazadtn.crm_client_profiles;
    `,
  },
  {
    // R3 — Drift activity_logs : 4 colonnes Phase 3B (entity_type / entity_label /
    // actor_id / actor_email) déclarées dans l'entité mais jamais migrées → toute
    // écriture d'audit échouait. 100 % ADDITIF + idempotent. INSERT non triggé par
    // l'append-only ; colonnes nullable → hash-chain et preuves existantes intactes.
    id: '2026-06-15-activity-logs-audit-columns',
    up: `
      ALTER TABLE mazadtn.activity_logs
        ADD COLUMN IF NOT EXISTS entity_type   VARCHAR,
        ADD COLUMN IF NOT EXISTS entity_label  VARCHAR,
        ADD COLUMN IF NOT EXISTS actor_id      UUID,
        ADD COLUMN IF NOT EXISTS actor_email   VARCHAR;
    `,
    down: `
      -- Rollback NON DESTRUCTIF : interdiction de DROP COLUMN sur la table d'audit légal.
      -- Réversibilité opérationnelle via ECS (revert image) ou restauration snapshot RDS.
      SELECT 1;
    `,
  },
  {
    // Support-Assign MVP — assignation/réassignation entre superviseur/huissier/vendeur.
    // 100 % ADDITIF + idempotent : 2 colonnes sur support_tickets + 1 table historique.
    id: '2026-06-15-support-ticket-assignments',
    up: `
      ALTER TABLE mazadtn.support_tickets
        ADD COLUMN IF NOT EXISTS assigned_by_user_id UUID,
        ADD COLUMN IF NOT EXISTS assigned_at         TIMESTAMPTZ;

      CREATE TABLE IF NOT EXISTS mazadtn.support_ticket_assignments (
        id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
        ticket_id     UUID         NOT NULL REFERENCES mazadtn.support_tickets(id) ON DELETE CASCADE,
        assigned_from UUID,
        assigned_to   UUID,
        assigned_role VARCHAR(20),
        assigned_by   UUID,
        assigned_at   TIMESTAMP    NOT NULL DEFAULT NOW(),
        comment       TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_support_assignments_ticket ON mazadtn.support_ticket_assignments(ticket_id);
      CREATE INDEX IF NOT EXISTS idx_support_assignments_to     ON mazadtn.support_ticket_assignments(assigned_to);
    `,
    down: `
      -- Rollback NON DESTRUCTIF (aucun DROP COLUMN). Réversibilité via ECS / snapshot.
      SELECT 1;
    `,
  },
];
