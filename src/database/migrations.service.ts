/**
 * MigrationsService
 *
 * Exécute les migrations SQL au démarrage de l'application.
 * Utilise des blocs DO $$ PL/pgSQL qui absorbent toutes les erreurs
 * "already exists" ou "relation does not exist" (permissions).
 * Chaque migration est idempotente et non-bloquante.
 */
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

@Injectable()
export class MigrationsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MigrationsService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.logger.log('Running startup DB migrations...');
    try {
      await this.runMigrations();
      this.logger.log('✅ DB migrations completed.');
    } catch (err: any) {
      this.logger.error(`Migration error (non-fatal): ${err?.message}`);
    }
  }

  private async run(label: string, sql: string): Promise<void> {
    try {
      await this.dataSource.query(sql);
      this.logger.log(`  ✓ ${label}`);
    } catch (err: any) {
      // Les blocs DO $$ devraient absorber toutes les erreurs,
      // mais on loggue sans crasher si une erreur inattendue remonte.
      this.logger.warn(`  ~ ${label}: ${err?.message?.slice(0, 120)}`);
    }
  }

  private async runMigrations(): Promise<void> {
    // ── seller_sales table (espace vendeur) ──────────────────────────────────
    await this.run(
      'seller_sales table',
      `CREATE TABLE IF NOT EXISTS mazadtn.seller_sales (
         id                   UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
         seller_user_id       UUID          NOT NULL,
         title                TEXT          NOT NULL,
         description          TEXT,
         start_at             TIMESTAMPTZ,
         end_at               TIMESTAMPTZ,
         location             TEXT,
         location_city        VARCHAR(255),
         location_governorate VARCHAR(255),
         seller_notes         TEXT,
         supervisor_notes     TEXT,
         status               VARCHAR(50)   NOT NULL DEFAULT 'draft',
         seller_name          VARCHAR(255),
         seller_type          VARCHAR(100),
         caution_amount       DECIMAL(12,3) NOT NULL DEFAULT 0,
         caution_enabled      BOOLEAN       NOT NULL DEFAULT false,
         currency             VARCHAR(10)   NOT NULL DEFAULT 'TND',
         real_sale_id         UUID,
         created_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
         updated_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW()
       )`,
    );

    await this.run(
      'idx_seller_sales_user',
      `CREATE INDEX IF NOT EXISTS idx_seller_sales_user ON mazadtn.seller_sales(seller_user_id)`,
    );

    // ── 2026-04-23: Caution acheteur + inscriptions ventes ──────────────────

    // seller_sales.caution_enabled
    await this.run(
      'seller_sales.caution_enabled',
      `DO $$
       BEGIN
         ALTER TABLE mazadtn.seller_sales
           ADD COLUMN caution_enabled BOOLEAN NOT NULL DEFAULT false;
       EXCEPTION
         WHEN duplicate_column      THEN NULL;  -- déjà présente
         WHEN undefined_table       THEN NULL;  -- table inexistante (ignore)
         WHEN insufficient_privilege THEN NULL; -- pas les droits (ignore)
       END
       $$`,
    );

    // sales.caution_enabled
    await this.run(
      'sales.caution_enabled',
      `DO $$
       BEGIN
         ALTER TABLE mazadtn.sales
           ADD COLUMN caution_enabled BOOLEAN NOT NULL DEFAULT false;
       EXCEPTION
         WHEN duplicate_column       THEN NULL;
         WHEN undefined_table        THEN NULL;
         WHEN insufficient_privilege THEN NULL;
       END
       $$`,
    );

    // Table sale_registrations
    await this.run(
      'sale_registrations table',
      `CREATE TABLE IF NOT EXISTS mazadtn.sale_registrations (
         id                       UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
         sale_id                  UUID          NOT NULL,
         buyer_user_id            UUID          NOT NULL,
         buyer_email              VARCHAR(255),
         buyer_name               VARCHAR(255),
         status                   VARCHAR(30)   NOT NULL DEFAULT 'pending_payment',
         caution_amount           DECIMAL(12,3) NOT NULL DEFAULT 0,
         caution_paid             BOOLEAN       NOT NULL DEFAULT false,
         caution_paid_at          TIMESTAMPTZ,
         caution_payment_method   VARCHAR(100),
         caution_transaction_ref  VARCHAR(255),
         registered_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
         updated_at               TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
         notes                    TEXT,
         UNIQUE (sale_id, buyer_user_id)
       )`,
    );

    // Index
    await this.run(
      'idx_sale_reg_sale_id',
      `CREATE INDEX IF NOT EXISTS idx_sale_reg_sale_id
       ON mazadtn.sale_registrations(sale_id)`,
    );

    await this.run(
      'idx_sale_reg_buyer',
      `CREATE INDEX IF NOT EXISTS idx_sale_reg_buyer
       ON mazadtn.sale_registrations(buyer_user_id)`,
    );

    await this.run(
      'idx_sale_reg_sale_buyer',
      `CREATE INDEX IF NOT EXISTS idx_sale_reg_sale_buyer
       ON mazadtn.sale_registrations(sale_id, buyer_user_id)`,
    );

    // ── 2026-04-24: Système de notation vendeur ──────────────────────────────

    await this.run(
      'seller_reviews table',
      `CREATE TABLE IF NOT EXISTS mazadtn.seller_reviews (
         id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
         seller_id            UUID        NOT NULL,
         buyer_user_id        UUID        NOT NULL,
         lot_id               UUID        NOT NULL,
         payment_id           UUID,
         rating_overall       SMALLINT    NOT NULL,
         rating_description   SMALLINT    NOT NULL,
         rating_communication SMALLINT    NOT NULL,
         rating_delivery      SMALLINT    NOT NULL,
         rating_reliability   SMALLINT    NOT NULL,
         comment              TEXT,
         is_visible           BOOLEAN     NOT NULL DEFAULT true,
         created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
         updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
         CONSTRAINT chk_sr_overall       CHECK (rating_overall       BETWEEN 1 AND 5),
         CONSTRAINT chk_sr_description   CHECK (rating_description   BETWEEN 1 AND 5),
         CONSTRAINT chk_sr_communication CHECK (rating_communication BETWEEN 1 AND 5),
         CONSTRAINT chk_sr_delivery      CHECK (rating_delivery      BETWEEN 1 AND 5),
         CONSTRAINT chk_sr_reliability   CHECK (rating_reliability   BETWEEN 1 AND 5)
       )`,
    );

    await this.run(
      'uq_seller_review_lot_buyer',
      `DO $$
       BEGIN
         ALTER TABLE mazadtn.seller_reviews
           ADD CONSTRAINT uq_seller_review_lot_buyer UNIQUE (lot_id, buyer_user_id);
       EXCEPTION
         WHEN duplicate_table       THEN NULL;
         WHEN duplicate_object      THEN NULL;
         WHEN undefined_table       THEN NULL;
         WHEN insufficient_privilege THEN NULL;
       END
       $$`,
    );

    await this.run(
      'idx_seller_reviews_seller_id',
      `CREATE INDEX IF NOT EXISTS idx_seller_reviews_seller_id
       ON mazadtn.seller_reviews(seller_id)`,
    );

    await this.run(
      'idx_seller_reviews_buyer',
      `CREATE INDEX IF NOT EXISTS idx_seller_reviews_buyer
       ON mazadtn.seller_reviews(buyer_user_id)`,
    );

    await this.run(
      'idx_seller_reviews_lot',
      `CREATE INDEX IF NOT EXISTS idx_seller_reviews_lot
       ON mazadtn.seller_reviews(lot_id)`,
    );

    await this.run(
      'idx_seller_reviews_visible',
      `CREATE INDEX IF NOT EXISTS idx_seller_reviews_visible
       ON mazadtn.seller_reviews(seller_id, is_visible)`,
    );

    // ── 2026-04-28: Système d'alertes acheteur ──────────────────────────────

    await this.run(
      'user_alerts table',
      `CREATE TABLE IF NOT EXISTS mazadtn.user_alerts (
         id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         user_id       UUID         NOT NULL,
         category_ids  TEXT[]       NOT NULL DEFAULT '{}',
         is_active     BOOLEAN      NOT NULL DEFAULT true,
         frequency     VARCHAR(20)  NOT NULL DEFAULT 'daily',
         last_sent_at  TIMESTAMPTZ,
         label         VARCHAR(100),
         created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
         updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
         CONSTRAINT fk_user_alert_user FOREIGN KEY (user_id)
           REFERENCES mazadtn.users(id) ON DELETE CASCADE
       )`,
    );

    await this.run(
      'idx_user_alerts_user_id',
      `CREATE INDEX IF NOT EXISTS idx_user_alerts_user_id
       ON mazadtn.user_alerts(user_id)`,
    );

    await this.run(
      'idx_user_alerts_active',
      `CREATE INDEX IF NOT EXISTS idx_user_alerts_active
       ON mazadtn.user_alerts(is_active) WHERE is_active = true`,
    );

    // ── 2026-04-29: Supervisor-seller assignments ────────────────────────────
    await this.run(
      'supervisor_sellers table',
      `CREATE TABLE IF NOT EXISTS mazadtn.supervisor_sellers (
         id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
         supervisor_user_id  UUID        NOT NULL,
         seller_id           UUID        NOT NULL,
         assigned_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
         assigned_by         UUID,
         UNIQUE(supervisor_user_id, seller_id)
       )`,
    );
    await this.run(
      'idx_supervisor_sellers_sup',
      `CREATE INDEX IF NOT EXISTS idx_supervisor_sellers_sup
       ON mazadtn.supervisor_sellers(supervisor_user_id)`,
    );
    await this.run(
      'idx_supervisor_sellers_sel',
      `CREATE INDEX IF NOT EXISTS idx_supervisor_sellers_sel
       ON mazadtn.supervisor_sellers(seller_id)`,
    );
    await this.run(
      'sales.created_by',
      `DO $$
       BEGIN
         ALTER TABLE mazadtn.sales ADD COLUMN created_by UUID;
       EXCEPTION
         WHEN duplicate_column      THEN NULL;
         WHEN undefined_table       THEN NULL;
         WHEN insufficient_privilege THEN NULL;
       END
       $$`,
    );

    // ====================================================================
    // 2026-05-21 — Cancellation workflow (Sales/Lots) + Bailiff office
    // ISO 27001 compliant: snapshots + integrity hash + actor traceability
    // ====================================================================

    // --- bailiff_offices : registre des bureaux d'huissiers ----------------
    await this.run(
      'bailiff_offices table',
      `CREATE TABLE IF NOT EXISTS mazadtn.bailiff_offices (
         id                    UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         name                  VARCHAR(255) NOT NULL,
         lawyer_card_number    VARCHAR(100),
         address               TEXT,
         city                  VARCHAR(255),
         governorate           VARCHAR(255),
         phone                 VARCHAR(50),
         email                 VARCHAR(255),
         status                VARCHAR(30)  NOT NULL DEFAULT 'active',
         created_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
         updated_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW()
       )`,
    );

    // --- users.bailiff_office_id ------------------------------------------
    await this.run(
      'users.bailiff_office_id',
      `DO $$
       BEGIN
         ALTER TABLE mazadtn.users ADD COLUMN bailiff_office_id UUID;
       EXCEPTION
         WHEN duplicate_column THEN NULL;
         WHEN undefined_table  THEN NULL;
       END $$`,
    );

    await this.run(
      'idx_users_bailiff_office',
      `CREATE INDEX IF NOT EXISTS idx_users_bailiff_office
       ON mazadtn.users(bailiff_office_id) WHERE bailiff_office_id IS NOT NULL`,
    );

    // --- sales : champs huissier / juridique ------------------------------
    await this.run(
      'sales.created_by_role',
      `DO $$
       BEGIN
         ALTER TABLE mazadtn.sales ADD COLUMN created_by_role VARCHAR(30);
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'sales.bailiff_office_id',
      `DO $$
       BEGIN
         ALTER TABLE mazadtn.sales ADD COLUMN bailiff_office_id UUID;
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'sales.assigned_bailiff_id',
      `DO $$
       BEGIN
         ALTER TABLE mazadtn.sales ADD COLUMN assigned_bailiff_id UUID;
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'idx_sales_status',
      `CREATE INDEX IF NOT EXISTS idx_sales_status ON mazadtn.sales(status)`,
    );

    await this.run(
      'idx_sales_bailiff_office',
      `CREATE INDEX IF NOT EXISTS idx_sales_bailiff_office
       ON mazadtn.sales(bailiff_office_id) WHERE bailiff_office_id IS NOT NULL`,
    );

    await this.run(
      'idx_lots_status',
      `CREATE INDEX IF NOT EXISTS idx_lots_status ON mazadtn.lots(status)`,
    );

    // --- activity_logs : extension ISO 27001 ------------------------------
    // snapshot_before/after, integrity_hash, ip_address, user_agent, actor_role,
    // request_id, previous_status, new_status, category, severity
    await this.run(
      'activity_logs.actor_role',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.activity_logs ADD COLUMN actor_role VARCHAR(30);
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'activity_logs.snapshot_before',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.activity_logs ADD COLUMN snapshot_before JSONB;
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'activity_logs.snapshot_after',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.activity_logs ADD COLUMN snapshot_after JSONB;
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'activity_logs.integrity_hash',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.activity_logs ADD COLUMN integrity_hash VARCHAR(64);
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'activity_logs.ip_address',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.activity_logs ADD COLUMN ip_address VARCHAR(64);
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'activity_logs.user_agent',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.activity_logs ADD COLUMN user_agent TEXT;
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'activity_logs.request_id',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.activity_logs ADD COLUMN request_id VARCHAR(64);
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'activity_logs.previous_status',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.activity_logs ADD COLUMN previous_status VARCHAR(50);
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'activity_logs.new_status',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.activity_logs ADD COLUMN new_status VARCHAR(50);
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'activity_logs.category',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.activity_logs ADD COLUMN category VARCHAR(50);
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'activity_logs.severity',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.activity_logs ADD COLUMN severity VARCHAR(20) DEFAULT 'INFO';
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'idx_activity_logs_entity',
      `CREATE INDEX IF NOT EXISTS idx_activity_logs_entity
       ON mazadtn.activity_logs("entity", "entityId")`,
    );

    await this.run(
      'idx_activity_logs_action',
      `CREATE INDEX IF NOT EXISTS idx_activity_logs_action
       ON mazadtn.activity_logs(action)`,
    );

    // --- cancellation_requests : table principale du workflow -------------
    await this.run(
      'cancellation_requests table',
      `CREATE TABLE IF NOT EXISTS mazadtn.cancellation_requests (
         id                          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         entity_type                 VARCHAR(20)  NOT NULL,
         entity_id                   UUID         NOT NULL,
         sale_id                     UUID,
         lot_id                      UUID,
         requested_by_user_id        UUID         NOT NULL,
         requested_by_role           VARCHAR(30)  NOT NULL,
         reason                      TEXT         NOT NULL,
         category                    VARCHAR(30)  NOT NULL,
         status                      VARCHAR(40)  NOT NULL DEFAULT 'REQUESTED',
         requires_bailiff_approval   BOOLEAN      NOT NULL DEFAULT FALSE,
         bailiff_decision            VARCHAR(20),
         bailiff_decision_by         UUID,
         bailiff_decision_at         TIMESTAMPTZ,
         bailiff_decision_reason     TEXT,
         approved_by_user_id         UUID,
         approved_at                 TIMESTAMPTZ,
         rejected_by_user_id         UUID,
         rejected_at                 TIMESTAMPTZ,
         rejection_reason            TEXT,
         previous_status             VARCHAR(50),
         new_status                  VARCHAR(50),
         refund_required             BOOLEAN      NOT NULL DEFAULT FALSE,
         refund_status               VARCHAR(30)  NOT NULL DEFAULT 'NONE',
         is_force_cancel             BOOLEAN      NOT NULL DEFAULT FALSE,
         force_cancel_justification  TEXT,
         snapshot_before             JSONB,
         snapshot_after              JSONB,
         integrity_hash              VARCHAR(64),
         created_at                  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
         updated_at                  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
       )`,
    );

    // Défensif : si la table existait déjà avec un schéma partiel (cas observé
    // en prod 2026-05-21 — column cr.rejection_reason does not exist), on
    // ajoute toutes les colonnes manquantes en une passe. ADD COLUMN IF NOT
    // EXISTS est NO-OP si la colonne est déjà présente.
    await this.run(
      'cancellation_requests ensure columns',
      `ALTER TABLE mazadtn.cancellation_requests
         ADD COLUMN IF NOT EXISTS entity_type                VARCHAR(20),
         ADD COLUMN IF NOT EXISTS entity_id                  UUID,
         ADD COLUMN IF NOT EXISTS sale_id                    UUID,
         ADD COLUMN IF NOT EXISTS lot_id                     UUID,
         ADD COLUMN IF NOT EXISTS requested_by_user_id       UUID,
         ADD COLUMN IF NOT EXISTS requested_by_role          VARCHAR(30),
         ADD COLUMN IF NOT EXISTS reason                     TEXT,
         ADD COLUMN IF NOT EXISTS category                   VARCHAR(30),
         ADD COLUMN IF NOT EXISTS status                     VARCHAR(40)  DEFAULT 'REQUESTED',
         ADD COLUMN IF NOT EXISTS requires_bailiff_approval  BOOLEAN      DEFAULT FALSE,
         ADD COLUMN IF NOT EXISTS bailiff_decision           VARCHAR(20),
         ADD COLUMN IF NOT EXISTS bailiff_decision_by        UUID,
         ADD COLUMN IF NOT EXISTS bailiff_decision_at        TIMESTAMPTZ,
         ADD COLUMN IF NOT EXISTS bailiff_decision_reason    TEXT,
         ADD COLUMN IF NOT EXISTS approved_by_user_id        UUID,
         ADD COLUMN IF NOT EXISTS approved_at                TIMESTAMPTZ,
         ADD COLUMN IF NOT EXISTS rejected_by_user_id        UUID,
         ADD COLUMN IF NOT EXISTS rejected_at                TIMESTAMPTZ,
         ADD COLUMN IF NOT EXISTS rejection_reason           TEXT,
         ADD COLUMN IF NOT EXISTS previous_status            VARCHAR(50),
         ADD COLUMN IF NOT EXISTS new_status                 VARCHAR(50),
         ADD COLUMN IF NOT EXISTS refund_required            BOOLEAN      DEFAULT FALSE,
         ADD COLUMN IF NOT EXISTS refund_status              VARCHAR(30)  DEFAULT 'NONE',
         ADD COLUMN IF NOT EXISTS is_force_cancel            BOOLEAN      DEFAULT FALSE,
         ADD COLUMN IF NOT EXISTS force_cancel_justification TEXT,
         ADD COLUMN IF NOT EXISTS snapshot_before            JSONB,
         ADD COLUMN IF NOT EXISTS snapshot_after             JSONB,
         ADD COLUMN IF NOT EXISTS integrity_hash             VARCHAR(64),
         ADD COLUMN IF NOT EXISTS created_at                 TIMESTAMPTZ  DEFAULT NOW(),
         ADD COLUMN IF NOT EXISTS updated_at                 TIMESTAMPTZ  DEFAULT NOW()`,
    );

    await this.run(
      'idx_cancellation_requests_status',
      `CREATE INDEX IF NOT EXISTS idx_cancellation_requests_status
       ON mazadtn.cancellation_requests(status)`,
    );

    await this.run(
      'idx_cancellation_requests_entity',
      `CREATE INDEX IF NOT EXISTS idx_cancellation_requests_entity
       ON mazadtn.cancellation_requests(entity_type, entity_id)`,
    );

    await this.run(
      'idx_cancellation_requests_sale',
      `CREATE INDEX IF NOT EXISTS idx_cancellation_requests_sale
       ON mazadtn.cancellation_requests(sale_id) WHERE sale_id IS NOT NULL`,
    );

    await this.run(
      'idx_cancellation_requests_lot',
      `CREATE INDEX IF NOT EXISTS idx_cancellation_requests_lot
       ON mazadtn.cancellation_requests(lot_id) WHERE lot_id IS NOT NULL`,
    );

    // Unicité : une seule demande ACTIVE par entité (REQUESTED, BAILIFF_PENDING,
    // CANCELLATION_PENDING, LEGAL_DISPUTE_REQUIRED). Partial unique index.
    await this.run(
      'uniq_active_cancellation_per_entity',
      `CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_cancellation_per_entity
       ON mazadtn.cancellation_requests(entity_type, entity_id)
       WHERE status IN ('REQUESTED','BAILIFF_PENDING','CANCELLATION_PENDING','LEGAL_DISPUTE_REQUIRED')`,
    );

    // --- payments : champs refund -----------------------------------------
    await this.run(
      'payments.refund_required',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.payments ADD COLUMN refund_required BOOLEAN NOT NULL DEFAULT FALSE;
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'payments.refund_status',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.payments ADD COLUMN refund_status VARCHAR(30) NOT NULL DEFAULT 'NONE';
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'payments.refund_reason',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.payments ADD COLUMN refund_reason TEXT;
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'payments.refund_reviewed_by',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.payments ADD COLUMN refund_reviewed_by UUID;
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'payments.refund_reviewed_at',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.payments ADD COLUMN refund_reviewed_at TIMESTAMPTZ;
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    // ─── legal_reviews : workflow de révision juridique (huissier) ─────────
    // Une vente peut être assignée à un huissier pour révision avant publication.
    // Statuts : pending → assigned → in_review → resubmitted → published | rejected
    await this.run(
      'legal_reviews table',
      `CREATE TABLE IF NOT EXISTS mazadtn.legal_reviews (
         id                UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         sale_id           UUID         NOT NULL,
         status            VARCHAR(40)  NOT NULL DEFAULT 'pending',
         bailiff_id        UUID,
         assigned_by       UUID,
         assigned_at       TIMESTAMPTZ,
         resubmitted_at    TIMESTAMPTZ,
         published_at      TIMESTAMPTZ,
         rejected_at       TIMESTAMPTZ,
         rejected_by       UUID,
         rejection_reason  TEXT,
         notes             TEXT,
         created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
         updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
       )`,
    );

    // Défensif : ADD COLUMN IF NOT EXISTS si table déjà créée avec schéma partiel
    await this.run(
      'legal_reviews ensure columns',
      `ALTER TABLE mazadtn.legal_reviews
         ADD COLUMN IF NOT EXISTS sale_id          UUID,
         ADD COLUMN IF NOT EXISTS status           VARCHAR(40) DEFAULT 'pending',
         ADD COLUMN IF NOT EXISTS bailiff_id       UUID,
         ADD COLUMN IF NOT EXISTS assigned_by      UUID,
         ADD COLUMN IF NOT EXISTS assigned_at      TIMESTAMPTZ,
         ADD COLUMN IF NOT EXISTS resubmitted_at   TIMESTAMPTZ,
         ADD COLUMN IF NOT EXISTS published_at     TIMESTAMPTZ,
         ADD COLUMN IF NOT EXISTS rejected_at      TIMESTAMPTZ,
         ADD COLUMN IF NOT EXISTS rejected_by      UUID,
         ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
         ADD COLUMN IF NOT EXISTS notes            TEXT,
         ADD COLUMN IF NOT EXISTS created_at       TIMESTAMPTZ DEFAULT NOW(),
         ADD COLUMN IF NOT EXISTS updated_at       TIMESTAMPTZ DEFAULT NOW()`,
    );

    await this.run(
      'idx_legal_reviews_sale',
      `CREATE INDEX IF NOT EXISTS idx_legal_reviews_sale
       ON mazadtn.legal_reviews(sale_id)`,
    );

    await this.run(
      'idx_legal_reviews_status',
      `CREATE INDEX IF NOT EXISTS idx_legal_reviews_status
       ON mazadtn.legal_reviews(status)`,
    );

    await this.run(
      'idx_legal_reviews_bailiff',
      `CREATE INDEX IF NOT EXISTS idx_legal_reviews_bailiff
       ON mazadtn.legal_reviews(bailiff_id) WHERE bailiff_id IS NOT NULL`,
    );

    // ─── legal_review_history : trace de chaque transition d'état ──────────
    await this.run(
      'legal_review_history table',
      `CREATE TABLE IF NOT EXISTS mazadtn.legal_review_history (
         id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         review_id     UUID         NOT NULL,
         sale_id       UUID         NOT NULL,
         action        VARCHAR(50)  NOT NULL,
         from_status   VARCHAR(40),
         to_status     VARCHAR(40),
         actor_id      UUID,
         actor_role    VARCHAR(30),
         notes         TEXT,
         metadata      JSONB,
         created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
       )`,
    );

    await this.run(
      'idx_legal_review_history_review',
      `CREATE INDEX IF NOT EXISTS idx_legal_review_history_review
       ON mazadtn.legal_review_history(review_id)`,
    );

    await this.run(
      'idx_legal_review_history_sale',
      `CREATE INDEX IF NOT EXISTS idx_legal_review_history_sale
       ON mazadtn.legal_review_history(sale_id)`,
    );

    // ─── PHASE 3A — Versioning sale_versions + lot_versions ────────────────
    // Tables append-only stockant chaque snapshot d'une vente / lot avec
    // hash chain (previous_hash → current_hash) pour traçabilité forte.
    // Une version est créée à chaque transition critique : création,
    // modification importante, publication, annulation, soft-delete.
    //
    // Champs :
    //   - entity_id : référence vers sales.id ou lots.id
    //   - version_no : entier incrémental par entity (1, 2, 3, ...)
    //   - payload : snapshot JSONB de l'entité (clés triées canoniques)
    //   - payload_hash : SHA-256 du payload sérialisé
    //   - previous_hash : current_hash de la version N-1 (NULL pour v1)
    //   - current_hash : SHA-256(previous_hash || payload_hash || meta)
    //   - actor_id / actor_role : qui a déclenché la version
    //   - reason : motif de la nouvelle version
    //   - event_type : 'created' | 'updated' | 'published' | 'cancelled' | 'deleted'
    //   - created_at_utc : timestamp UTC
    await this.run(
      'sale_versions table',
      `CREATE TABLE IF NOT EXISTS mazadtn.sale_versions (
         id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         entity_id       UUID         NOT NULL,
         version_no      INTEGER      NOT NULL,
         payload         JSONB        NOT NULL,
         payload_hash    VARCHAR(64)  NOT NULL,
         previous_hash   VARCHAR(64),
         current_hash    VARCHAR(64)  NOT NULL,
         actor_id        UUID,
         actor_role      VARCHAR(30),
         reason          TEXT,
         event_type      VARCHAR(30)  NOT NULL DEFAULT 'updated',
         metadata        JSONB,
         created_at_utc  TIMESTAMPTZ  NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')
       )`,
    );

    await this.run(
      'idx_sale_versions_entity',
      `CREATE INDEX IF NOT EXISTS idx_sale_versions_entity
       ON mazadtn.sale_versions(entity_id, version_no DESC)`,
    );

    await this.run(
      'idx_sale_versions_current_hash',
      `CREATE INDEX IF NOT EXISTS idx_sale_versions_current_hash
       ON mazadtn.sale_versions(current_hash)`,
    );

    await this.run(
      'uniq_sale_versions_entity_version',
      `CREATE UNIQUE INDEX IF NOT EXISTS uniq_sale_versions_entity_version
       ON mazadtn.sale_versions(entity_id, version_no)`,
    );

    await this.run(
      'lot_versions table',
      `CREATE TABLE IF NOT EXISTS mazadtn.lot_versions (
         id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         entity_id       UUID         NOT NULL,
         sale_id         UUID,
         version_no      INTEGER      NOT NULL,
         payload         JSONB        NOT NULL,
         payload_hash    VARCHAR(64)  NOT NULL,
         previous_hash   VARCHAR(64),
         current_hash    VARCHAR(64)  NOT NULL,
         actor_id        UUID,
         actor_role      VARCHAR(30),
         reason          TEXT,
         event_type      VARCHAR(30)  NOT NULL DEFAULT 'updated',
         metadata        JSONB,
         created_at_utc  TIMESTAMPTZ  NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')
       )`,
    );

    await this.run(
      'idx_lot_versions_entity',
      `CREATE INDEX IF NOT EXISTS idx_lot_versions_entity
       ON mazadtn.lot_versions(entity_id, version_no DESC)`,
    );

    await this.run(
      'idx_lot_versions_sale',
      `CREATE INDEX IF NOT EXISTS idx_lot_versions_sale
       ON mazadtn.lot_versions(sale_id) WHERE sale_id IS NOT NULL`,
    );

    await this.run(
      'uniq_lot_versions_entity_version',
      `CREATE UNIQUE INDEX IF NOT EXISTS uniq_lot_versions_entity_version
       ON mazadtn.lot_versions(entity_id, version_no)`,
    );

    // ─── PHASE 3B — Hash chain sur activity_logs ──────────────────────────
    // L'audit ISO 27001 exige une chaîne de hash globale détectable. On
    // ajoute previous_hash + current_hash + payload_hash en plus de
    // l'existant integrity_hash (qui reste pour compat).
    // Note : NULL pour les anciens logs (start point acceptable).
    await this.run(
      'activity_logs.previous_hash',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.activity_logs ADD COLUMN previous_hash VARCHAR(64);
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'activity_logs.current_hash',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.activity_logs ADD COLUMN current_hash VARCHAR(64);
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'activity_logs.payload_hash',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.activity_logs ADD COLUMN payload_hash VARCHAR(64);
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'idx_activity_logs_current_hash',
      `CREATE INDEX IF NOT EXISTS idx_activity_logs_current_hash
       ON mazadtn.activity_logs(current_hash) WHERE current_hash IS NOT NULL`,
    );

    // ─── PHASE 3E — Soft delete columns ──────────────────────────────────
    await this.run(
      'sales.deleted_at',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.sales ADD COLUMN deleted_at TIMESTAMPTZ;
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'sales.deleted_by',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.sales ADD COLUMN deleted_by UUID;
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'sales.deleted_reason',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.sales ADD COLUMN deleted_reason TEXT;
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'lots.deleted_at',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.lots ADD COLUMN deleted_at TIMESTAMPTZ;
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'lots.deleted_by',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.lots ADD COLUMN deleted_by UUID;
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    await this.run(
      'lots.deleted_reason',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.lots ADD COLUMN deleted_reason TEXT;
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );

    // ─── PHASE 5B — legal_signatures (Ed25519) ────────────────────────────
    // Stocke chaque signature cryptographique d'une décision juridique :
    //  - resource_type identifie l'action signée (sale_publication, etc.)
    //  - payload_canonical = JSON exact (clés triées) qui a été signé
    //  - signature = base64 Ed25519 (88 char)
    //  - public_key_fingerprint = SHA-256 de la PEM publique → identifie la clé
    //
    // Append-only : aucune mise à jour ni suppression via le service.
    await this.run(
      'legal_signatures table',
      `CREATE TABLE IF NOT EXISTS mazadtn.legal_signatures (
         id                      UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         resource_type           VARCHAR(64)  NOT NULL,
         resource_id             UUID         NOT NULL,
         sale_id                 UUID,
         signed_by_user_id       UUID,
         signed_by_role          VARCHAR(64),
         payload_hash            CHAR(64)     NOT NULL,
         payload_canonical       JSONB        NOT NULL,
         signature               TEXT         NOT NULL,
         algorithm               VARCHAR(32)  NOT NULL DEFAULT 'ed25519',
         public_key_fingerprint  CHAR(64)     NOT NULL,
         signed_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
         metadata                JSONB
       )`,
    );

    await this.run(
      'idx_legal_signatures_resource',
      `CREATE INDEX IF NOT EXISTS idx_legal_signatures_resource
       ON mazadtn.legal_signatures(resource_type, resource_id)`,
    );

    await this.run(
      'idx_legal_signatures_sale',
      `CREATE INDEX IF NOT EXISTS idx_legal_signatures_sale
       ON mazadtn.legal_signatures(sale_id) WHERE sale_id IS NOT NULL`,
    );

    await this.run(
      'idx_legal_signatures_signed_by',
      `CREATE INDEX IF NOT EXISTS idx_legal_signatures_signed_by
       ON mazadtn.legal_signatures(signed_by_user_id) WHERE signed_by_user_id IS NOT NULL`,
    );

    await this.run(
      'idx_legal_signatures_signed_at',
      `CREATE INDEX IF NOT EXISTS idx_legal_signatures_signed_at
       ON mazadtn.legal_signatures(signed_at DESC)`,
    );

    await this.run(
      'idx_legal_signatures_fingerprint',
      `CREATE INDEX IF NOT EXISTS idx_legal_signatures_fingerprint
       ON mazadtn.legal_signatures(public_key_fingerprint)`,
    );
  }
}
// migration-cache-bust-2026052200-5B
