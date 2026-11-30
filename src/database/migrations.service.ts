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
import { AUDIT_APPEND_ONLY_STATEMENTS } from './migrations/audit-append-only.ddl';
import { MigrationRunner } from './migrations/migration-runner';
import { VERSIONED_MIGRATIONS } from './migrations/versioned-migrations';
import { SECURITY_ENGINE_STATEMENTS } from './migrations/security-engine.ddl';
import { GROWTH_FOUNDATIONS_STATEMENTS } from './migrations/growth-foundations.ddl';
import { GROWTH_ENGINE_STATEMENTS } from './migrations/growth-engine.ddl';
import { GROWTH_ALERTS_STATEMENTS } from './migrations/growth-alerts.ddl';
import { GROWTH_INTERESTS_STATEMENTS } from './migrations/growth-interests.ddl';
import { GROWTH_RECOMMENDATIONS_STATEMENTS } from './migrations/growth-recommendations.ddl';
import { GROWTH_RECO_ACTIVATION_STATEMENTS } from './migrations/growth-recommendations-activation.ddl';
import { GROWTH_SEO_STATEMENTS } from './migrations/growth-seo.ddl';
import { GROWTH_EXPERIMENTS_STATEMENTS } from './migrations/growth-experiments.ddl';
import { GROWTH_PLACEMENTS_STATEMENTS } from './migrations/growth-placements.ddl';
import { BANKING_STATEMENTS } from './migrations/banking.ddl';
import { WORKFLOW_AUDIT_STATEMENTS } from './migrations/workflow-audit.ddl';
import { WORKFLOW_AUDIT_V4A_STATEMENTS } from './migrations/workflow-audit-v4a.ddl';
import { MARKETING_ATTRIBUTION_STATEMENTS } from './migrations/marketing-attribution.ddl';
import { MARKETING_AI_STATEMENTS } from './migrations/marketing-ai.ddl';
import { CAMPAIGN_MANAGER_STATEMENTS } from './migrations/campaign-manager.ddl';
import { DECISION_ENGINE_STATEMENTS } from './migrations/decision-engine.ddl';
import { ML_READINESS_STATEMENTS } from './migrations/ml-readiness.ddl';
import { TEMPORAL_COLLECTION_STATEMENTS } from './migrations/temporal-collection.ddl';
import { CREATIFY_STATEMENTS } from './migrations/creatify.ddl';
import { OPS_ERROR_WATCHER_STATEMENTS } from './migrations/ops-error-watcher.ddl';
import { MULTILINGUAL_CONTENT_STATEMENTS } from './migrations/multilingual-content.ddl';
import { ADMIN_BADGES_STATEMENTS } from './migrations/admin-badges.ddl';

@Injectable()
export class MigrationsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MigrationsService.name);
  private runner!: MigrationRunner;

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.logger.log('Running startup DB migrations...');
    // P0-2 — runner observable (compteurs + schema_migrations + log ERROR complet)
    this.runner = new MigrationRunner(
      (sql, params) => this.dataSource.query(sql, params),
      this.logger,
    );
    await this.runner.ensureSchemaMigrationsTable();

    try {
      await this.runMigrations();
    } catch (err: any) {
      // Un crash du runner lui-même (hors run()) reste compté et tracé.
      this.logger.error(
        `Migration runner crashed: ${err?.message}`,
        err?.stack,
      );
      this.runner.stats.failed++;
      this.runner.stats.unexpectedErrors.push(`runner: ${err?.message}`);
    }

    const s = this.runner.stats;
    this.logger.log(
      `✅ DB migrations done — success=${s.success} failed=${s.failed} skipped=${s.skipped}`,
    );
    if (s.failed > 0) {
      this.logger.error(
        `[P0-2] ${s.failed} migration(s) en ÉCHEC inattendu : ${s.unexpectedErrors.join(
          ' | ',
        )}`,
      );
    }
    // En mode strict (MIGRATIONS_STRICT=true, défaut OFF), refuse de démarrer.
    this.runner.assertNoFailuresIfStrict();
  }

  private async run(label: string, sql: string): Promise<void> {
    // P0-2 — délègue au runner observable (plus de masquage silencieux).
    return this.runner.run(label, sql);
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

    // ── 2026-07-14: Code de retrait acheteur + validation de livraison vendeur ──
    // pickup_code = code secret remis à l'acheteur au paiement ; le vendeur le vérifie
    // à la remise du lot → delivery_status passe 'awaiting_pickup' → 'delivered'.
    await this.run(
      'payments pickup_code + delivery columns',
      `DO $$
       BEGIN
         ALTER TABLE mazadtn.payments
           ADD COLUMN IF NOT EXISTS pickup_code     VARCHAR(12),
           ADD COLUMN IF NOT EXISTS pickup_code_at  TIMESTAMPTZ,
           ADD COLUMN IF NOT EXISTS delivery_status VARCHAR(30),
           ADD COLUMN IF NOT EXISTS delivered_at    TIMESTAMPTZ,
           ADD COLUMN IF NOT EXISTS delivered_by    VARCHAR(255);
       EXCEPTION
         WHEN undefined_table        THEN NULL;
         WHEN insufficient_privilege THEN NULL;
       END
       $$`,
    );

    // ── Facture acheteur GROUPÉE : numéro unique partagé par les lots réglés ensemble ──
    await this.run(
      'payments buyer_invoice_number column',
      `DO $$
       BEGIN
         ALTER TABLE mazadtn.payments
           ADD COLUMN IF NOT EXISTS buyer_invoice_number VARCHAR(32);
         CREATE INDEX IF NOT EXISTS idx_payments_buyer_invoice_number
           ON mazadtn.payments (buyer_invoice_number);
       EXCEPTION
         WHEN undefined_table        THEN NULL;
         WHEN insufficient_privilege THEN NULL;
       END
       $$`,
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

    // ── 2026-07-27: Dunning Phase 3 — forfait de caution sur défaut de paiement ──
    // Enregistrement SEUL (pas d'encaissement : caution simulée, PSP absent).
    await this.run(
      'sale_registrations caution_forfeited columns',
      `DO $$
       BEGIN
         ALTER TABLE mazadtn.sale_registrations
           ADD COLUMN IF NOT EXISTS caution_forfeited    BOOLEAN NOT NULL DEFAULT false,
           ADD COLUMN IF NOT EXISTS caution_forfeited_at TIMESTAMPTZ;
       EXCEPTION
         WHEN undefined_table        THEN NULL;
         WHEN insufficient_privilege THEN NULL;
       END
       $$`,
    );

    // 2026-07-10 (RG inscription vente) : horodatage de l'acceptation
    // « CGV + conditions de la vente » (critère A4). Additif idempotent.
    await this.run(
      'sale_registrations.terms_accepted_at',
      `ALTER TABLE mazadtn.sale_registrations
         ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ`,
    );

    // 2026-07-10 (RG KYC par vente) : mode KYC de la vente pour la cascade
    // global/vente/catégorie. 'inherit' (défaut) = suit le réglage global.
    await this.run(
      'sales.kyc_mode',
      `ALTER TABLE mazadtn.sales
         ADD COLUMN IF NOT EXISTS kyc_mode VARCHAR(20) NOT NULL DEFAULT 'inherit'`,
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

    // 2026-06-20 : mot-clé optionnel — filtre les lots par titre (ILIKE) en plus
    // des catégories. NULL/vide = comportement catégorie seule (rétro-compatible).
    await this.run(
      'user_alerts.keyword',
      `DO $$
       BEGIN
         ALTER TABLE mazadtn.user_alerts
           ADD COLUMN keyword VARCHAR(120);
       EXCEPTION
         WHEN duplicate_column       THEN NULL;
         WHEN undefined_table        THEN NULL;
         WHEN insufficient_privilege THEN NULL;
       END
       $$`,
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

    await this.run(
      'sales.seller_id',
      `DO $$
       BEGIN
         ALTER TABLE mazadtn.sales ADD COLUMN seller_id UUID;
       EXCEPTION
         WHEN duplicate_column      THEN NULL;
         WHEN undefined_table       THEN NULL;
         WHEN insufficient_privilege THEN NULL;
       END
       $$`,
    );

    await this.run(
      'lot_views table',
      `CREATE TABLE IF NOT EXISTS mazadtn.lot_views (
         lot_id      UUID        NOT NULL,
         viewer_key  VARCHAR(80) NOT NULL,
         viewed_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
         PRIMARY KEY (lot_id, viewer_key)
       )`,
    );

    // 2026-09-16 — Journalisation des questions visiteurs sur un lot (Q&R).
    // ⚠️ Une table `lot_questions` LEGACY existait déjà en prod (schéma base44 :
    // question_text/answer_text/buyer_name/buyer_email, + 8 lignes d'historique).
    // On CONSERVE ce schéma (le code s'y aligne) et on AJOUTE seulement les colonnes
    // manquantes (status, recipients, email_sent, answer_emailed, lot_title/ref) via
    // ADD COLUMN IF NOT EXISTS → réparateur, idempotent, aucun historique perdu.
    // Le CREATE ci-dessous ne sert qu'aux environnements neufs (mêmes noms de colonnes).
    await this.run(
      'lot_questions table',
      `CREATE TABLE IF NOT EXISTS mazadtn.lot_questions (
         id               UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         lot_id           UUID,
         buyer_user_id    UUID,
         buyer_name       VARCHAR(160),
         buyer_email      VARCHAR(200),
         question_text    TEXT         NOT NULL,
         answer_text      TEXT,
         answered_by      UUID,
         answered_by_name VARCHAR(160),
         answered_at      TIMESTAMPTZ,
         lot_title        TEXT,
         lot_reference    TEXT,
         recipients       TEXT,
         email_sent       BOOLEAN      NOT NULL DEFAULT false,
         answer_emailed   BOOLEAN      NOT NULL DEFAULT false,
         status           VARCHAR(20)  NOT NULL DEFAULT 'open',
         created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
         updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
       )`,
    );
    // Colonnes manquantes sur la table LEGACY (no-op si déjà présentes / si table neuve).
    await this.run(
      'lot_questions add columns',
      `ALTER TABLE mazadtn.lot_questions
         ADD COLUMN IF NOT EXISTS lot_title      TEXT,
         ADD COLUMN IF NOT EXISTS lot_reference  TEXT,
         ADD COLUMN IF NOT EXISTS recipients     TEXT,
         ADD COLUMN IF NOT EXISTS email_sent     BOOLEAN     NOT NULL DEFAULT false,
         ADD COLUMN IF NOT EXISTS answer_emailed BOOLEAN     NOT NULL DEFAULT false,
         ADD COLUMN IF NOT EXISTS status         VARCHAR(20) NOT NULL DEFAULT 'open',
         ADD COLUMN IF NOT EXISTS updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
    );
    // Défaut d'id (au cas où la table legacy n'en aurait pas) → INSERT sans id OK.
    await this.run(
      'lot_questions id default',
      `ALTER TABLE mazadtn.lot_questions ALTER COLUMN id SET DEFAULT gen_random_uuid()`,
    );
    // La table LEGACY avait buyer_user_id NOT NULL → bloquait les questions de
    // visiteurs ANONYMES (pas d'id). On rend la colonne nullable (idempotent).
    await this.run(
      'lot_questions buyer_user_id nullable',
      `ALTER TABLE mazadtn.lot_questions ALTER COLUMN buyer_user_id DROP NOT NULL`,
    );
    // Backfill statut des lignes historiques : répondues si answer_text non vide.
    await this.run(
      'lot_questions backfill status',
      `UPDATE mazadtn.lot_questions
          SET status = CASE
            WHEN answer_text IS NOT NULL AND TRIM(answer_text) <> '' THEN 'answered'
            ELSE 'open' END
        WHERE status IS NULL OR status = ''`,
    );
    await this.run(
      'idx_lot_questions_status',
      `CREATE INDEX IF NOT EXISTS idx_lot_questions_status
       ON mazadtn.lot_questions(status, created_at DESC)`,
    );
    await this.run(
      'idx_lot_questions_lot',
      `CREATE INDEX IF NOT EXISTS idx_lot_questions_lot
       ON mazadtn.lot_questions(lot_id)`,
    );

    // 2026-08-16 — Présence temps réel des UTILISATEURS authentifiés.
    // last_seen_at rafraîchi par PresenceInterceptor + heartbeat front → alimente
    // le KPI « Utilisateurs connectés » (compte, pas visiteur anonyme). Additif idempotent.
    await this.run(
      'users.last_seen_at',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.users ADD COLUMN last_seen_at TIMESTAMPTZ;
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );
    await this.run(
      'idx_users_last_seen_at',
      `CREATE INDEX IF NOT EXISTS idx_users_last_seen_at
       ON mazadtn.users(last_seen_at) WHERE last_seen_at IS NOT NULL`,
    );

    await this.run(
      'sales.commission_override',
      `DO $$
       BEGIN
         ALTER TABLE mazadtn.sales ADD COLUMN commission_override_enabled BOOLEAN NOT NULL DEFAULT false;
         ALTER TABLE mazadtn.sales ADD COLUMN commission_override_percent NUMERIC(6,3);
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

    // ── 2026-07-24: Import de leads (ex. Facebook Lead Ads) → provenance du compte.
    // Additif idempotent. NULL = inscription classique (rétro-compatible).
    await this.run(
      'users.acquisition_source',
      `DO $$ BEGIN
         ALTER TABLE mazadtn.users ADD COLUMN acquisition_source VARCHAR(40);
       EXCEPTION WHEN duplicate_column THEN NULL; WHEN undefined_table THEN NULL;
       END $$`,
    );
    await this.run(
      'idx_users_acquisition_source',
      `CREATE INDEX IF NOT EXISTS idx_users_acquisition_source
       ON mazadtn.users(acquisition_source) WHERE acquisition_source IS NOT NULL`,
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

    // FIX 2026-05-24 : DB columns en snake_case (entity_id) via @Column name
    // sur l'entité. Le quoted "entityId" cherchait une colonne inexistante →
    // index jamais créé (erreur swallowed par IF NOT EXISTS / catch interne).
    await this.run(
      'idx_activity_logs_entity',
      `CREATE INDEX IF NOT EXISTS idx_activity_logs_entity
       ON mazadtn.activity_logs(entity, entity_id)`,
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

    // ─── legal_lot_decisions : décision PAR LOT de l'huissier (avis, NON destructif) ──
    // L'huissier peut valider/refuser chaque lot d'une vente en révision. Enregistrement
    // seul (badge + audit) : ne publie PAS le lot et ne change PAS l'état de la vente
    // (la publication reste au niveau vente via le superviseur). UNIQUE(lot_id) → upsert.
    await this.run(
      'legal_lot_decisions table',
      `CREATE TABLE IF NOT EXISTS mazadtn.legal_lot_decisions (
         id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         lot_id          VARCHAR(64)  NOT NULL,
         sale_id         VARCHAR(64),
         decision        VARCHAR(20)  NOT NULL,
         reason          TEXT,
         decided_by      UUID,
         decided_by_role VARCHAR(30),
         created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
         updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
         CONSTRAINT uq_legal_lot_decisions_lot UNIQUE (lot_id)
       )`,
    );

    await this.run(
      'idx_legal_lot_decisions_sale',
      `CREATE INDEX IF NOT EXISTS idx_legal_lot_decisions_sale
       ON mazadtn.legal_lot_decisions(sale_id)`,
    );

    // ─── V2.1 huissier : priorité + échéance sur legal_reviews (colonnes additives) ──
    // `priority` = override manuel éventuel (haute|moyenne|basse) ; sinon la priorité est
    // DÉRIVÉE de l'ancienneté (created_at) côté requête. `due_at` = échéance optionnelle.
    // Additif : NULL par défaut → aucun impact sur l'existant.
    await this.run(
      'legal_reviews priority/due_at columns',
      `ALTER TABLE mazadtn.legal_reviews
         ADD COLUMN IF NOT EXISTS priority VARCHAR(10),
         ADD COLUMN IF NOT EXISTS due_at TIMESTAMPTZ`,
    );

    // ─── ÉTAPE 3A HUISSIER — Checklist documentaire juridique (moteur data-driven) ──
    // Référentiel VERSIONNÉ et configurable des exigences documentaires. Une exigence
    // n'est EFFECTIVE que si status='approved' AND active=true (et dans sa fenêtre
    // effective_from/effective_to). Par DÉFAUT la table est VIDE → 0 exigence en prod,
    // aucune checklist appliquée, aucun blocage. Le contenu métier est fourni séparément
    // (proposition DRAFT non seedée). Additif + idempotent, tables neuves → 0 impact existant.
    await this.run(
      'legal_document_requirements table',
      `CREATE TABLE IF NOT EXISTS mazadtn.legal_document_requirements (
         id                   UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         code                 VARCHAR(80)  NOT NULL,
         label                VARCHAR(255) NOT NULL,
         description          TEXT,
         category             VARCHAR(60),
         sale_type            VARCHAR(60),
         lot_category_id      VARCHAR(64),
         procedure_type       VARCHAR(60),
         jurisdiction         VARCHAR(80),
         required             BOOLEAN      NOT NULL DEFAULT false,
         blocking             BOOLEAN      NOT NULL DEFAULT false,
         allow_not_applicable BOOLEAN      NOT NULL DEFAULT true,
         active               BOOLEAN      NOT NULL DEFAULT false,
         status               VARCHAR(20)  NOT NULL DEFAULT 'draft',
         version              INTEGER      NOT NULL DEFAULT 1,
         effective_from       TIMESTAMPTZ,
         effective_to         TIMESTAMPTZ,
         legal_basis          TEXT,
         validation_comment   TEXT,
         validated_by         UUID,
         validated_at         TIMESTAMPTZ,
         display_order        INTEGER      NOT NULL DEFAULT 100,
         validity_days        INTEGER,
         created_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
         updated_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
         CONSTRAINT uq_legal_doc_requirements_code_ver UNIQUE (code, version)
       )`,
    );
    await this.run(
      'idx_legal_doc_requirements_effective',
      `CREATE INDEX IF NOT EXISTS idx_legal_doc_requirements_effective
       ON mazadtn.legal_document_requirements(status, active)`,
    );
    await this.run(
      'idx_legal_doc_requirements_category',
      `CREATE INDEX IF NOT EXISTS idx_legal_doc_requirements_category
       ON mazadtn.legal_document_requirements(category)`,
    );
    await this.run(
      'idx_legal_doc_requirements_lot_category',
      `CREATE INDEX IF NOT EXISTS idx_legal_doc_requirements_lot_category
       ON mazadtn.legal_document_requirements(lot_category_id)`,
    );

    // Rattachement d'une exigence à un dossier (état par vente). UNIQUE(sale_id, requirement_id)
    // → upsert idempotent. Statuts : missing|provided|pending_review|verified|rejected|expired|not_applicable.
    await this.run(
      'sale_legal_documents table',
      `CREATE TABLE IF NOT EXISTS mazadtn.sale_legal_documents (
         id                 UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         sale_id            UUID         NOT NULL,
         requirement_id     UUID         NOT NULL,
         requirement_code   VARCHAR(80),
         document_id        UUID,
         status             VARCHAR(20)  NOT NULL DEFAULT 'missing',
         expires_at         TIMESTAMPTZ,
         submitted_by       UUID,
         submitted_at       TIMESTAMPTZ,
         verified_by        UUID,
         verified_at        TIMESTAMPTZ,
         rejected_by        UUID,
         rejected_at        TIMESTAMPTZ,
         rejection_reason   TEXT,
         correction_comment TEXT,
         is_not_applicable  BOOLEAN      NOT NULL DEFAULT false,
         created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
         updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
         CONSTRAINT uq_sale_legal_documents UNIQUE (sale_id, requirement_id)
       )`,
    );
    await this.run(
      'idx_sale_legal_documents_sale',
      `CREATE INDEX IF NOT EXISTS idx_sale_legal_documents_sale
       ON mazadtn.sale_legal_documents(sale_id)`,
    );
    await this.run(
      'idx_sale_legal_documents_status',
      `CREATE INDEX IF NOT EXISTS idx_sale_legal_documents_status
       ON mazadtn.sale_legal_documents(status)`,
    );
    await this.run(
      'idx_sale_legal_documents_expires',
      `CREATE INDEX IF NOT EXISTS idx_sale_legal_documents_expires
       ON mazadtn.sale_legal_documents(expires_at)`,
    );

    // Historique documentaire (append-only) — DISTINCT de l'historique juridique général.
    await this.run(
      'sale_legal_document_history table',
      `CREATE TABLE IF NOT EXISTS mazadtn.sale_legal_document_history (
         id                     UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
         sale_id                UUID        NOT NULL,
         requirement_id         UUID,
         sale_legal_document_id UUID,
         requirement_code       VARCHAR(80),
         action                 VARCHAR(40) NOT NULL,
         previous_status        VARCHAR(20),
         new_status             VARCHAR(20),
         actor_id               UUID,
         actor_role             VARCHAR(30),
         reason                 TEXT,
         comment                TEXT,
         created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
       )`,
    );
    await this.run(
      'idx_sale_legal_document_history_sale',
      `CREATE INDEX IF NOT EXISTS idx_sale_legal_document_history_sale
       ON mazadtn.sale_legal_document_history(sale_id, created_at DESC)`,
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

    // ─────────────────────────────────────────────────────────────────────────
    // Sprint Facturation Huissier 2026-06 — tables bailiff_* (idempotent).
    // Gated en logique par BAILIFF_BILLING_ENABLED ; le schéma est créé
    // inconditionnellement (vide tant que la facturation est OFF) pour permettre
    // l'activation par feature-flag sans nouveau déploiement de schéma.
    // ─────────────────────────────────────────────────────────────────────────
    await this.run(
      'bailiff_invoices table',
      `CREATE TABLE IF NOT EXISTS mazadtn.bailiff_invoices (
         id                        UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
         invoice_number            VARCHAR(40)   NOT NULL UNIQUE,
         invoice_type              VARCHAR(40)   NOT NULL,
         status                    VARCHAR(20)   NOT NULL DEFAULT 'DRAFT',
         sale_id                   UUID,
         lot_id                    UUID,
         pv_id                     UUID,
         bailiff_id                UUID          NOT NULL,
         bailiff_office_id         UUID,
         fee_rule_id               UUID,
         currency                  VARCHAR(10)   NOT NULL DEFAULT 'TND',
         base_amount               NUMERIC(12,3) NOT NULL DEFAULT 0,
         fee_percent               NUMERIC(5,2)  NOT NULL DEFAULT 0,
         subtotal_amount           NUMERIC(12,3) NOT NULL DEFAULT 0,
         tax_rate                  NUMERIC(5,2)  NOT NULL DEFAULT 0,
         tax_amount                NUMERIC(12,3) NOT NULL DEFAULT 0,
         total_amount              NUMERIC(12,3) NOT NULL DEFAULT 0,
         mazadtn_commission_amount NUMERIC(12,3) NOT NULL DEFAULT 0,
         bailiff_net_amount        NUMERIC(12,3) NOT NULL DEFAULT 0,
         idempotency_key           VARCHAR(200),
         pdf_s3_key                TEXT,
         pdf_sha256                VARCHAR(64),
         audit_log_id              UUID,
         current_hash              VARCHAR(64),
         previous_hash             VARCHAR(64),
         metadata                  JSONB,
         issued_at                 TIMESTAMPTZ,
         due_at                    TIMESTAMPTZ,
         paid_at                   TIMESTAMPTZ,
         cancelled_at              TIMESTAMPTZ,
         cancellation_reason       TEXT,
         created_by                UUID,
         created_at                TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
         updated_at                TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
         deleted_at                TIMESTAMPTZ
       )`,
    );
    await this.run(
      'bailiff_invoice_seq sequence',
      `CREATE SEQUENCE IF NOT EXISTS mazadtn.bailiff_invoice_seq START WITH 1 INCREMENT BY 1`,
    );
    await this.run(
      'uq_bailiff_invoices_idem',
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_bailiff_invoices_idem
       ON mazadtn.bailiff_invoices(idempotency_key)
       WHERE idempotency_key IS NOT NULL AND deleted_at IS NULL`,
    );

    // Compteur de numérotation séquentielle des bordereaux acheteur (série AP-AAAA-NNNNN).
    // Attribution ATOMIQUE (UPSERT ... RETURNING) DANS la transaction de création du
    // paiement → ni doublon ni trou (le n° n'est consommé que si le paiement commit).
    await this.run(
      'invoice_number_sequences table',
      `CREATE TABLE IF NOT EXISTS mazadtn.invoice_number_sequences (
         series       VARCHAR(8)   NOT NULL,
         year         INTEGER      NOT NULL,
         last_number  BIGINT       NOT NULL DEFAULT 0,
         updated_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
         PRIMARY KEY (series, year)
       )`,
    );

    // Factures de commission MazadTN → vendeur (pièce comptable), 1 par vendeur × mois.
    // Numéro FC-AAAA-NNNNN assigné une seule fois (idempotent) puis figé.
    await this.run(
      'commission_invoices table',
      `CREATE TABLE IF NOT EXISTS mazadtn.commission_invoices (
         id             UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
         seller_id      UUID,
         year           INTEGER       NOT NULL,
         month          INTEGER       NOT NULL,
         invoice_number VARCHAR(32)   NOT NULL,
         ht             NUMERIC(14,3) NOT NULL DEFAULT 0,
         vat            NUMERIC(14,3) NOT NULL DEFAULT 0,
         ttc            NUMERIC(14,3) NOT NULL DEFAULT 0,
         lot_count      INTEGER       NOT NULL DEFAULT 0,
         issued_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
         created_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW()
       )`,
    );
    await this.run(
      'uq_commission_invoices_seller_period',
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_commission_invoices_seller_period
         ON mazadtn.commission_invoices(seller_id, year, month)`,
    );

    // Relance d'activation — suivi par compte (plafond 3, anti-spam 5 j).
    await this.run(
      'users activation relance columns',
      `ALTER TABLE mazadtn.users
         ADD COLUMN IF NOT EXISTS activation_relance_count   INTEGER     NOT NULL DEFAULT 0,
         ADD COLUMN IF NOT EXISTS activation_last_relance_at  TIMESTAMPTZ`,
    );

    // Espace vendeur — Documents : la table mazadtn.seller_documents existe déjà
    // (module DocumentsController, clé user_id + statut de validation) ; l'espace
    // vendeur réutilise l'API /documents. Pas de table à créer ici.

    // Espace vendeur — Modèles de lot (gabarits réutilisables).
    await this.run(
      'seller_lot_templates table',
      `CREATE TABLE IF NOT EXISTS mazadtn.seller_lot_templates (
         id          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         seller_id   UUID         NOT NULL,
         name        VARCHAR(255) NOT NULL,
         payload     JSONB        NOT NULL DEFAULT '{}'::jsonb,
         created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
         updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
       )`,
    );
    await this.run(
      'idx_seller_lot_templates_seller',
      `CREATE INDEX IF NOT EXISTS idx_seller_lot_templates_seller ON mazadtn.seller_lot_templates(seller_id)`,
    );
    await this.run(
      'idx_bailiff_invoices_bailiff',
      `CREATE INDEX IF NOT EXISTS idx_bailiff_invoices_bailiff ON mazadtn.bailiff_invoices(bailiff_id)`,
    );
    await this.run(
      'idx_bailiff_invoices_office',
      `CREATE INDEX IF NOT EXISTS idx_bailiff_invoices_office ON mazadtn.bailiff_invoices(bailiff_office_id)`,
    );
    await this.run(
      'idx_bailiff_invoices_sale',
      `CREATE INDEX IF NOT EXISTS idx_bailiff_invoices_sale ON mazadtn.bailiff_invoices(sale_id)`,
    );
    await this.run(
      'idx_bailiff_invoices_status',
      `CREATE INDEX IF NOT EXISTS idx_bailiff_invoices_status ON mazadtn.bailiff_invoices(status)`,
    );
    await this.run(
      'idx_bailiff_invoices_type',
      `CREATE INDEX IF NOT EXISTS idx_bailiff_invoices_type ON mazadtn.bailiff_invoices(invoice_type)`,
    );

    await this.run(
      'bailiff_payments table',
      `CREATE TABLE IF NOT EXISTS mazadtn.bailiff_payments (
         id                UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
         invoice_id        UUID          NOT NULL,
         bailiff_id        UUID          NOT NULL,
         amount            NUMERIC(12,3) NOT NULL DEFAULT 0,
         currency          VARCHAR(10)   NOT NULL DEFAULT 'TND',
         payment_method    VARCHAR(40)   NOT NULL,
         payment_reference VARCHAR(160),
         status            VARCHAR(20)   NOT NULL DEFAULT 'RECORDED',
         recorded_by       UUID,
         payment_date      TIMESTAMPTZ,
         metadata          JSONB,
         created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
         updated_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
         deleted_at        TIMESTAMPTZ
       )`,
    );
    await this.run(
      'idx_bailiff_payments_invoice',
      `CREATE INDEX IF NOT EXISTS idx_bailiff_payments_invoice ON mazadtn.bailiff_payments(invoice_id)`,
    );
    await this.run(
      'idx_bailiff_payments_bailiff',
      `CREATE INDEX IF NOT EXISTS idx_bailiff_payments_bailiff ON mazadtn.bailiff_payments(bailiff_id)`,
    );
    await this.run(
      'idx_bailiff_payments_status',
      `CREATE INDEX IF NOT EXISTS idx_bailiff_payments_status ON mazadtn.bailiff_payments(status)`,
    );

    await this.run(
      'bailiff_fee_rules table',
      `CREATE TABLE IF NOT EXISTS mazadtn.bailiff_fee_rules (
         id                UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
         bailiff_id        UUID,
         bailiff_office_id UUID,
         service_type      VARCHAR(40)   NOT NULL,
         pricing_mode      VARCHAR(30)   NOT NULL DEFAULT 'FIXED',
         fixed_amount      NUMERIC(12,3),
         percentage_rate   NUMERIC(5,2),
         tax_rate          NUMERIC(5,2)  NOT NULL DEFAULT 19,
         min_amount        NUMERIC(12,3),
         max_amount        NUMERIC(12,3),
         is_active         BOOLEAN       NOT NULL DEFAULT true,
         effective_from    TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
         effective_to      TIMESTAMPTZ,
         created_by        UUID,
         created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
         updated_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
         deleted_at        TIMESTAMPTZ
       )`,
    );
    await this.run(
      'idx_bailiff_fee_rules_type',
      `CREATE INDEX IF NOT EXISTS idx_bailiff_fee_rules_type ON mazadtn.bailiff_fee_rules(service_type)`,
    );
    await this.run(
      'idx_bailiff_fee_rules_bailiff',
      `CREATE INDEX IF NOT EXISTS idx_bailiff_fee_rules_bailiff ON mazadtn.bailiff_fee_rules(bailiff_id)`,
    );
    await this.run(
      'idx_bailiff_fee_rules_lookup',
      `CREATE INDEX IF NOT EXISTS idx_bailiff_fee_rules_lookup ON mazadtn.bailiff_fee_rules(service_type, bailiff_id, effective_from)`,
    );

    await this.run(
      'bailiff_wallets table',
      `CREATE TABLE IF NOT EXISTS mazadtn.bailiff_wallets (
         id                UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
         bailiff_id        UUID          NOT NULL,
         bailiff_office_id UUID,
         currency          VARCHAR(10)   NOT NULL DEFAULT 'TND',
         available_balance NUMERIC(14,3) NOT NULL DEFAULT 0,
         pending_balance   NUMERIC(14,3) NOT NULL DEFAULT 0,
         blocked_balance   NUMERIC(14,3) NOT NULL DEFAULT 0,
         total_earned      NUMERIC(14,3) NOT NULL DEFAULT 0,
         total_paid_out    NUMERIC(14,3) NOT NULL DEFAULT 0,
         created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
         updated_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
       )`,
    );
    await this.run(
      'idx_bailiff_wallets_bailiff',
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_bailiff_wallets_bailiff ON mazadtn.bailiff_wallets(bailiff_id)`,
    );

    await this.run(
      'bailiff_wallet_transactions table',
      `CREATE TABLE IF NOT EXISTS mazadtn.bailiff_wallet_transactions (
         id               UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
         wallet_id        UUID          NOT NULL,
         bailiff_id       UUID          NOT NULL,
         invoice_id       UUID,
         payment_id       UUID,
         transaction_type VARCHAR(40)   NOT NULL,
         amount           NUMERIC(12,3) NOT NULL DEFAULT 0,
         balance_before   NUMERIC(14,3) NOT NULL DEFAULT 0,
         balance_after    NUMERIC(14,3) NOT NULL DEFAULT 0,
         description      TEXT,
         idempotency_key  VARCHAR(200),
         created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW()
       )`,
    );
    await this.run(
      'idx_bailiff_wtx_wallet',
      `CREATE INDEX IF NOT EXISTS idx_bailiff_wtx_wallet ON mazadtn.bailiff_wallet_transactions(wallet_id)`,
    );
    await this.run(
      'idx_bailiff_wtx_bailiff',
      `CREATE INDEX IF NOT EXISTS idx_bailiff_wtx_bailiff ON mazadtn.bailiff_wallet_transactions(bailiff_id)`,
    );
    await this.run(
      'idx_bailiff_wtx_idem',
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_bailiff_wtx_idem
       ON mazadtn.bailiff_wallet_transactions(idempotency_key)
       WHERE idempotency_key IS NOT NULL`,
    );

    // ── Sprint A — Moteur de commissions V2 (ADDITIF, gaté côté code) ────────
    // Tables dédiées (UUID, compatibles lots réels). Aucune suppression,
    // aucune modification destructive. Inertes tant que COMMISSION_ENGINE_V2_ENABLED=false.
    await this.run(
      'commission_snapshots table',
      `CREATE TABLE IF NOT EXISTS mazadtn.commission_snapshots (
         id                      UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
         sale_id                 UUID,
         lot_id                  UUID          NOT NULL,
         category_id             UUID,
         category_label          VARCHAR(180),
         pricing_rule_id         INT,
         pricing_rule_label      VARCHAR(180),
         buyer_rate              DECIMAL(6,4)  NOT NULL,
         seller_rate             DECIMAL(6,4)  NOT NULL,
         buyer_fee_percent       DECIMAL(8,4)  NOT NULL,
         seller_fee_percent      DECIMAL(8,4)  NOT NULL,
         buyer_fee_amount        DECIMAL(14,3),
         seller_fee_amount       DECIMAL(14,3),
         platform_revenue_amount DECIMAL(14,3),
         min_fee_buyer           DECIMAL(12,3) NOT NULL DEFAULT 0,
         max_fee_buyer           DECIMAL(12,3),
         min_fee_seller          DECIMAL(12,3) NOT NULL DEFAULT 0,
         max_fee_seller          DECIMAL(12,3),
         vat_applicable          BOOLEAN       NOT NULL DEFAULT false,
         is_override             BOOLEAN       NOT NULL DEFAULT false,
         currency                VARCHAR(8)    NOT NULL DEFAULT 'TND',
         source                  VARCHAR(40),
         locked_by               VARCHAR(120),
         locked_at               TIMESTAMP     NOT NULL DEFAULT now(),
         created_at              TIMESTAMP     NOT NULL DEFAULT now()
       )`,
    );
    await this.run(
      'uq_commission_snapshots_lot',
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_commission_snapshots_lot
         ON mazadtn.commission_snapshots(lot_id)`,
    );
    await this.run(
      'idx_commission_snapshots_sale',
      `CREATE INDEX IF NOT EXISTS idx_commission_snapshots_sale
         ON mazadtn.commission_snapshots(sale_id)`,
    );
    await this.run(
      'commission_audit_trail table',
      `CREATE TABLE IF NOT EXISTS mazadtn.commission_audit_trail (
         id                SERIAL         PRIMARY KEY,
         event             VARCHAR(40)    NOT NULL,
         sale_id           UUID,
         lot_id            UUID,
         category_id       UUID,
         source_rule_id    INT,
         source_rule_label VARCHAR(180),
         buyer_rate        DECIMAL(6,4),
         seller_rate       DECIMAL(6,4),
         buyer_fee_amount  DECIMAL(14,3),
         seller_fee_amount DECIMAL(14,3),
         platform_revenue  DECIMAL(14,3),
         engine_version    VARCHAR(10)    NOT NULL DEFAULT 'v2',
         performed_by      VARCHAR(120),
         note              VARCHAR(300),
         created_at        TIMESTAMP      NOT NULL DEFAULT now()
       )`,
    );
    await this.run(
      'idx_commission_audit_sale',
      `CREATE INDEX IF NOT EXISTS idx_commission_audit_sale
         ON mazadtn.commission_audit_trail(sale_id)`,
    );
    await this.run(
      'idx_commission_audit_lot',
      `CREATE INDEX IF NOT EXISTS idx_commission_audit_lot
         ON mazadtn.commission_audit_trail(lot_id)`,
    );
    await this.run(
      'commission_override_audit table',
      `CREATE TABLE IF NOT EXISTS mazadtn.commission_override_audit (
         id                   UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
         sale_id              UUID,
         lot_id               UUID,
         category_id          UUID,
         pricing_rule_id      INT,
         pricing_rule_label   VARCHAR(180),
         original_buyer_rate  DECIMAL(6,4),
         original_seller_rate DECIMAL(6,4),
         override_buyer_rate  DECIMAL(6,4),
         override_seller_rate DECIMAL(6,4),
         reason               VARCHAR(500)  NOT NULL,
         performed_by         VARCHAR(120),
         performed_by_role    VARCHAR(40),
         created_at           TIMESTAMP     NOT NULL DEFAULT now()
       )`,
    );
    await this.run(
      'idx_commission_override_sale',
      `CREATE INDEX IF NOT EXISTS idx_commission_override_sale
         ON mazadtn.commission_override_audit(sale_id)`,
    );
    await this.run(
      'idx_commission_override_lot',
      `CREATE INDEX IF NOT EXISTS idx_commission_override_lot
         ON mazadtn.commission_override_audit(lot_id)`,
    );
    // Sprint A.2 — mapping déterministe catégorie(UUID) → règle (additif)
    await this.run(
      'commission_category_mapping table',
      `CREATE TABLE IF NOT EXISTS mazadtn.commission_category_mapping (
         id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         category_id     UUID         NOT NULL,
         pricing_rule_id INT          NOT NULL,
         created_by      VARCHAR(120),
         created_at      TIMESTAMP    NOT NULL DEFAULT now()
       )`,
    );
    await this.run(
      'uq_commission_category_mapping_cat',
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_commission_category_mapping_cat
         ON mazadtn.commission_category_mapping(category_id)`,
    );

    // ── Sprint F0 — Financial Settlement Engine (TTC, ADDITIF, gaté côté code) ──
    await this.run(
      'sale_financial_terms table',
      `CREATE TABLE IF NOT EXISTS mazadtn.sale_financial_terms (
         id                            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         sale_id                       UUID         NOT NULL,
         platform_commission_percent   DECIMAL(6,3) NOT NULL DEFAULT 5,
         bailiff_commission_type       VARCHAR(20)  NOT NULL DEFAULT 'NONE',
         bailiff_commission_percent    DECIMAL(6,3),
         bailiff_commission_fixed_ttc  DECIMAL(18,3),
         vat_rate                      DECIMAL(5,2) NOT NULL DEFAULT 19,
         locked_at                     TIMESTAMP,
         created_by                    VARCHAR(120),
         created_at                    TIMESTAMP    NOT NULL DEFAULT now()
       )`,
    );
    await this.run(
      'uq_sale_financial_terms_sale',
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_sale_financial_terms_sale
         ON mazadtn.sale_financial_terms(sale_id)`,
    );
    await this.run(
      'financial_settlements table',
      `CREATE TABLE IF NOT EXISTS mazadtn.financial_settlements (
         id                            UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
         sale_id                       UUID,
         lot_id                        UUID          NOT NULL,
         sale_type                     VARCHAR(20)   NOT NULL,
         adjudication_price            DECIMAL(18,3) NOT NULL,
         buyer_paid_amount             DECIMAL(18,3) NOT NULL,
         platform_commission_percent   DECIMAL(6,3)  NOT NULL,
         platform_commission_ttc        DECIMAL(18,3) NOT NULL,
         platform_commission_ht         DECIMAL(18,3) NOT NULL,
         platform_commission_vat        DECIMAL(18,3) NOT NULL,
         bailiff_commission_type        VARCHAR(20)   NOT NULL DEFAULT 'NONE',
         bailiff_commission_percent     DECIMAL(6,3),
         bailiff_commission_fixed_ttc   DECIMAL(18,3),
         bailiff_commission_ttc         DECIMAL(18,3) NOT NULL DEFAULT 0,
         bailiff_commission_ht          DECIMAL(18,3) NOT NULL DEFAULT 0,
         bailiff_commission_vat         DECIMAL(18,3) NOT NULL DEFAULT 0,
         seller_net_amount              DECIMAL(18,3) NOT NULL,
         vat_rate                       DECIMAL(5,2)  NOT NULL DEFAULT 19,
         currency                       VARCHAR(8)    NOT NULL DEFAULT 'TND',
         status                         VARCHAR(12)   NOT NULL DEFAULT 'DRAFT',
         locked_at                      TIMESTAMP,
         created_by                     VARCHAR(120),
         created_at                     TIMESTAMP     NOT NULL DEFAULT now()
       )`,
    );
    await this.run(
      'uq_financial_settlements_lot',
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_financial_settlements_lot
         ON mazadtn.financial_settlements(lot_id)`,
    );
    await this.run(
      'idx_financial_settlements_sale',
      `CREATE INDEX IF NOT EXISTS idx_financial_settlements_sale
         ON mazadtn.financial_settlements(sale_id)`,
    );
    await this.run(
      'financial_settlement_audit table',
      `CREATE TABLE IF NOT EXISTS mazadtn.financial_settlement_audit (
         id                       UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
         event                    VARCHAR(40)   NOT NULL,
         sale_id                  UUID,
         lot_id                   UUID,
         adjudication_price       DECIMAL(18,3),
         platform_commission_ttc   DECIMAL(18,3),
         platform_commission_ht    DECIMAL(18,3),
         platform_commission_vat   DECIMAL(18,3),
         bailiff_commission_ttc    DECIMAL(18,3),
         bailiff_commission_ht     DECIMAL(18,3),
         bailiff_commission_vat    DECIMAL(18,3),
         seller_net_amount         DECIMAL(18,3),
         performed_by             VARCHAR(120),
         source                   VARCHAR(60),
         flag_status              VARCHAR(20),
         note                     VARCHAR(300),
         created_at               TIMESTAMP     NOT NULL DEFAULT now()
       )`,
    );
    await this.run(
      'idx_financial_settlement_audit_lot',
      `CREATE INDEX IF NOT EXISTS idx_financial_settlement_audit_lot
         ON mazadtn.financial_settlement_audit(lot_id)`,
    );

    // ── F0.2 — PV adossé au Financial Settlement (additif, idempotent) ────────
    // Journal d'audit documentaire des PV (append-only) + colonnes de traçabilité
    // financière sur legal_documents. Aucune donnée historique modifiée.
    await this.run(
      'pv_audit_trail table',
      `CREATE TABLE IF NOT EXISTS mazadtn.pv_audit_trail (
         id                 UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         document_number    VARCHAR(64),
         sale_id            UUID,
         lot_id             UUID,
         settlement_id      UUID,
         event              VARCHAR(40)  NOT NULL,
         pv_hash            CHAR(64),
         performed_by       VARCHAR(120),
         performed_by_role  VARCHAR(64),
         source             VARCHAR(60),
         note               VARCHAR(300),
         created_at         TIMESTAMPTZ  NOT NULL DEFAULT now()
       )`,
    );
    await this.run(
      'idx_pv_audit_trail_sale',
      `CREATE INDEX IF NOT EXISTS idx_pv_audit_trail_sale
         ON mazadtn.pv_audit_trail(sale_id)`,
    );
    await this.run(
      'idx_pv_audit_trail_settlement',
      `CREATE INDEX IF NOT EXISTS idx_pv_audit_trail_settlement
         ON mazadtn.pv_audit_trail(settlement_id)`,
    );
    await this.run(
      'legal_documents pv_hash + settlement_id columns',
      `ALTER TABLE mazadtn.legal_documents
         ADD COLUMN IF NOT EXISTS pv_hash       CHAR(64),
         ADD COLUMN IF NOT EXISTS settlement_id UUID`,
    );

    // ── F0.3 — État de règlement vendeur (additif, idempotent) ───────────────
    await this.run(
      'seller_settlement_documents table',
      `CREATE TABLE IF NOT EXISTS mazadtn.seller_settlement_documents (
         id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         sale_id         UUID         NOT NULL,
         seller_id       UUID,
         settlement_hash CHAR(64),
         document_hash   CHAR(64),
         signature_id    UUID,
         language        VARCHAR(12)  DEFAULT 'bilingual',
         document_url    VARCHAR(1024),
         status          VARCHAR(16)  DEFAULT 'GENERATED',
         payload         JSONB,
         generated_at    TIMESTAMPTZ,
         created_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
       )`,
    );
    await this.run(
      'idx_seller_settlement_documents_sale',
      `CREATE INDEX IF NOT EXISTS idx_seller_settlement_documents_sale
         ON mazadtn.seller_settlement_documents(sale_id)`,
    );
    await this.run(
      'idx_seller_settlement_documents_seller',
      `CREATE INDEX IF NOT EXISTS idx_seller_settlement_documents_seller
         ON mazadtn.seller_settlement_documents(seller_id)`,
    );
    await this.run(
      'seller_settlement_audit table',
      `CREATE TABLE IF NOT EXISTS mazadtn.seller_settlement_audit (
         id                 UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
         document_id        UUID,
         sale_id            UUID,
         seller_id          UUID,
         event              VARCHAR(40)  NOT NULL,
         document_hash      CHAR(64),
         performed_by       VARCHAR(120),
         performed_by_role  VARCHAR(64),
         source             VARCHAR(60),
         note               VARCHAR(300),
         created_at         TIMESTAMPTZ  NOT NULL DEFAULT now()
       )`,
    );
    await this.run(
      'idx_seller_settlement_audit_sale',
      `CREATE INDEX IF NOT EXISTS idx_seller_settlement_audit_sale
         ON mazadtn.seller_settlement_audit(sale_id)`,
    );

    // ── SPRINT 2 — Security Engine V1 : modèle de données ADDITIF (monitor-only) ──
    // 9 tables security_* indépendantes (aucune FK dure) + extension additive de
    // fraud_alerts (risk_score, assigned_role) + seeds idempotents (règles
    // monitor_only, seuils enforcement OFF, flags OFF sauf security.monitor.enabled).
    // Aucun guard branché, aucun enforcement, aucun flux métier modifié.
    for (const stmt of SECURITY_ENGINE_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }

    // ── P0-7 — Append-only audit triggers (PHASE 3C) ─────────────────────────
    // Additif & idempotent. Crée la config (mode), le journal des violations,
    // la fonction trigger et les 4 triggers BEFORE UPDATE OR DELETE.
    // MODE INITIAL = OFF (seed ON CONFLICT DO NOTHING : un reboot ne réinitialise
    // jamais un mode déjà positionné). Aucune bascule ici — la bascule
    // (off→shadow→warning→enforce) est une opération DB délibérée et progressive
    // (cf. reports/append-only-analysis.md). Jamais OFF→ENFORCE direct.
    for (const stmt of AUDIT_APPEND_ONLY_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }

    // ── P0-2 — Migrations VERSIONNÉES (cadre up/down, nouvelles migrations) ───
    // Les 33 blocs legacy ci-dessus restent inchangés (réécriture = P1).
    // runVersioned() skippe une migration déjà appliquée (schema_migrations).
    for (const m of VERSIONED_MIGRATIONS) {
      await this.runner.runVersioned(m);
    }

    // ── Sprint G0.2 — Growth Foundations : tables ADDITIVES (outbox + audit) ──
    // 100 % additif, idempotent, aucune FK dure, aucun flux métier touché.
    // Tables vides tant que Growth est OFF (aucun wiring métier en G0.2).
    for (const stmt of GROWTH_FOUNDATIONS_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }

    // ── Sprint G0.3 — Growth Engine Core : ~22 tables ADDITIVES (consent, registries,
    // segmentation, campaigns, tracking, feed, kpi, governance). Idempotent, sans FK dure. ──
    for (const stmt of GROWTH_ENGINE_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }

    // ── Sprint G1.1 — Smart Alerts Engine : 7 tables ADDITIVES (rules, matches,
    // history, channels, frequency, templates, audit). Idempotent, sans FK dure,
    // vides tant que `growth.alerts.enabled` = OFF (défaut). SHADOW only. ──
    for (const stmt of GROWTH_ALERTS_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }

    // ── Sprint G1.2A — Interest Graph Engine : 7 tables ADDITIVES (profiles, scores,
    // events, history, weights, snapshots, audit) + seed des poids configurables.
    // Idempotent, sans FK dure, vides tant que `growth.interests.enabled` = OFF. SHADOW. ──
    for (const stmt of GROWTH_INTERESTS_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }

    // ── Sprint G1.2B — Recommendation Core : 7 tables ADDITIVES (profiles, scores,
    // history, cache, audit, weights, snapshots) + seed des poids. Idempotent, sans FK
    // dure, vides tant que `growth.recommendations.enabled` = OFF. SHADOW. ──
    for (const stmt of GROWTH_RECOMMENDATIONS_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }

    // ── Sprint G1.3 — Recommendation Activation Shadow : 5 tables ADDITIVES (exposures,
    // decisions, feedback, activation_audit, quality_metrics). Idempotent, sans FK dure,
    // vides tant que OFF. SHADOW only, aucune PII brute. ──
    for (const stmt of GROWTH_RECO_ACTIVATION_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }

    // ── Sprint G1.4 — SEO Intelligence Engine : 7 tables ADDITIVES (+ weights seedés).
    // Idempotent, sans FK dure, vides tant que `growth.seoEngine.enabled` = OFF. SHADOW,
    // NE PUBLIE RIEN, ne touche pas au sitemap live. ──
    for (const stmt of GROWTH_SEO_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }

    // ── Sprint G1.4A — Experimentation & Feature Management : 8 tables ADDITIVES.
    // Idempotent, sans FK dure, vides tant que `growth.experiments.enabled` = OFF.
    // Aucune expérimentation active ; décisions auditables. ──
    for (const stmt of GROWTH_EXPERIMENTS_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }

    // ── Sprint G2.1 — Placement Engine : 5 tables ADDITIVES + seed des placements.
    // Idempotent, sans FK dure, vides tant que `growth.placements.enabled` = OFF. SHADOW. ──
    for (const stmt of GROWTH_PLACEMENTS_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }

    // ── Banking Configuration Center — 3 tables ADDITIVES (banking_configurations,
    // banking_configuration_audits, payment_banking_snapshots). Idempotent, sans FK dure,
    // AUCUN seed de coordonnées, AUCUNE config active auto. Inerte tant que
    // BANKING_CONFIG_CENTER_ENABLED / BANKING_WINNER_EMAIL_ENABLED = false. ──
    for (const stmt of BANKING_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }

    // ── Sprint V2 — Moteur d'audit Workflow (workflow_audit_*) : ADDITIF, idempotent,
    // aucune FK dure, tables vides tant que WORKFLOW_AUDIT_ENABLED=false. ──
    for (const stmt of WORKFLOW_AUDIT_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }

    // ── Sprint V4-A — Case management (colonnes findings + actions enrichies + comments) :
    // ADDITIF (ADD COLUMN IF NOT EXISTS / CREATE TABLE IF NOT EXISTS), idempotent, aucune donnée
    // métier touchée. Inerte tant que WORKFLOW_AUDIT_CASE_MANAGEMENT_ENABLED=false. ──
    for (const stmt of WORKFLOW_AUDIT_V4A_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }

    // ── Phase 0.5 — Marketing AI Data Foundation : 4 tables ADDITIVES
    // (growth_visitor_session, growth_attribution_touch, growth_identity_link, lot_favorites)
    // + index. Idempotent, sans FK dure, AUCUNE IP brute. Inertes tant que les flags
    // growth.attribution/identityStitching/favorites sont OFF (défaut). Aucun appel externe. ──
    for (const stmt of MARKETING_ATTRIBUTION_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }

    // ── Phase 1 — AI Marketing Assistant : 2 tables ADDITIVES (growth_ai_generation,
    // growth_marketing_content_draft) + index. Idempotent, sans FK dure, AUCUNE PII.
    // Inertes tant que growth.ai.enabled est OFF. Aucun appel externe. ──
    for (const stmt of MARKETING_AI_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }

    // ── Phase 2 — Campaign Manager : 7 tables ADDITIVES (plan + lots + creatives +
    // audience + schedule + execution + audit). Idempotent, sans FK dure, aucune PII.
    // Inertes tant que growth.campaigns.enabled est OFF. Dry-run only. ──
    for (const stmt of CAMPAIGN_MANAGER_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }

    // ── Phase 3 — Decision Engine : 5 tables ADDITIVES (snapshot + recommendation +
    // alert + audit). Idempotent, sans FK dure, aucune PII. Inertes tant que
    // growth.decisionEngine.enabled est OFF. Recommandation only, aucune action. ──
    for (const stmt of DECISION_ENGINE_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }
    // ── Phase 4 — ML Readiness : 5 tables ADDITIVES de MÉTADONNÉES (dataset_run + model +
    // evaluation + shadow_prediction + audit). Idempotent, sans FK dure, aucune PII, aucune
    // copie de données analytiques. Inertes tant que growth.ml.enabled est OFF. Aucune
    // prédiction ne déclenche d'action métier (shadow comparatif uniquement). ──
    for (const stmt of ML_READINESS_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }
    // ── Phase 5 — Temporal Data Instrumentation : 3 tables ADDITIVES (snapshot IMMUABLE +
    // outcome SÉPARÉ + audit). Idempotent, sans FK dure, aucune PII, aucune vue mêlant
    // outcomes/snapshots. Inertes tant que growth.temporalCollection.enabled est OFF. ──
    for (const stmt of TEMPORAL_COLLECTION_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }
    // ── Connecteur Creatify (vidéos marketing IA, ARABIC_ONLY) : table ADDITIVE
    // idempotente. Inerte tant que CREATIFY_ENABLED=false. Aucune FK dure. ──
    for (const stmt of CREATIFY_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }
    // ── Gardien d'exploitation : 1 table ADDITIVE idempotente (ops_error_events) +
    // index. Capture des incidents backend (5xx) dédupliqués par empreinte. Sans FK
    // dure, aucune PII sensible. Inerte tant que OPS_ERROR_WATCHER_ENABLED=false
    // (aucune ligne écrite ; table vide). ──
    for (const stmt of OPS_ERROR_WATCHER_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }
    // ── PHASE 8B-1 : contenus multilingues (lots/ventes). 8 colonnes ADDITIVES
    // nullable (title_ar/en, description_ar/en) + table content_translation_history.
    // Strictement additif, sans backfill ; les champs FR d'origine restent canoniques
    // et les variantes ne sont jamais injectées dans les snapshots signés/hachés. ──
    for (const stmt of MULTILINGUAL_CONTENT_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }
    // ── Pastilles de nouveautés (sidebar Admin) : 2 tables ADDITIVES idempotentes
    // (admin_badge_config = baseline d'activation ; admin_badge_ack = état de lecture
    // PAR admin, event_id stable). Aucune donnée métier modifiée. Le service ne les
    // utilise que si ADMIN_BADGES_ENABLED=true (sinon l'UI garde son comportement). ──
    for (const stmt of ADMIN_BADGES_STATEMENTS) {
      await this.run(stmt.label, stmt.sql);
    }
  }
}
// migration-cache-bust-2026052200-5B
// bailiff-billing-phase3-2026-06
