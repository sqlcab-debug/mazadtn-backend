/**
 * SecurityDbInitService
 *
 * Creates the 3 security tables on startup (before other services
 * run their onModuleInit cleanup queries).
 * Uses DataSource directly so there is no chicken-and-egg dependency.
 */
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Injectable()
export class SecurityDbInitService implements OnModuleInit {
  private readonly logger = new Logger(SecurityDbInitService.name);

  constructor(private readonly dataSource: DataSource) {}

  async onModuleInit(): Promise<void> {
    const qr = this.dataSource.createQueryRunner();
    await qr.connect();
    try {
      // ── refresh_tokens ──────────────────────────────────────────────────
      await qr.query(`
        CREATE TABLE IF NOT EXISTS mazadtn.refresh_tokens (
          id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id      UUID NOT NULL,
          token_hash   VARCHAR(255) NOT NULL,
          expires_at   TIMESTAMPTZ NOT NULL,
          is_revoked   BOOLEAN NOT NULL DEFAULT FALSE,
          ip_address   VARCHAR(64),
          user_agent   VARCHAR(512),
          created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await qr.query(`
        CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id
          ON mazadtn.refresh_tokens (user_id);
      `);
      await qr.query(`
        CREATE INDEX IF NOT EXISTS idx_refresh_tokens_expires_at
          ON mazadtn.refresh_tokens (expires_at);
      `);

      // ── brute_force_tracking ─────────────────────────────────────────────
      await qr.query(`
        CREATE TABLE IF NOT EXISTS mazadtn.brute_force_tracking (
          id               SERIAL PRIMARY KEY,
          identifier       VARCHAR(255) NOT NULL UNIQUE,
          attempts         INT NOT NULL DEFAULT 0,
          last_attempt_at  TIMESTAMPTZ,
          blocked_until    TIMESTAMPTZ,
          created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await qr.query(`
        CREATE INDEX IF NOT EXISTS idx_brute_force_identifier
          ON mazadtn.brute_force_tracking (identifier);
      `);

      // ── mfa_secrets ───────────────────────────────────────────────────────
      await qr.query(`
        CREATE TABLE IF NOT EXISTS mazadtn.mfa_secrets (
          id           SERIAL PRIMARY KEY,
          user_id      UUID NOT NULL UNIQUE,
          secret       VARCHAR(512) NOT NULL,
          is_enabled   BOOLEAN NOT NULL DEFAULT FALSE,
          backup_codes JSONB,
          created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await qr.query(`
        CREATE INDEX IF NOT EXISTS idx_mfa_secrets_user_id
          ON mazadtn.mfa_secrets (user_id);
      `);

      // ── security_audit_logs ───────────────────────────────────────────────
      await qr.query(`
        CREATE TABLE IF NOT EXISTS mazadtn.security_audit_logs (
          id           SERIAL PRIMARY KEY,
          action       VARCHAR(100) NOT NULL,
          user_id      VARCHAR(100),
          ip_address   VARCHAR(64),
          user_agent   VARCHAR(512),
          details      JSONB,
          severity     VARCHAR(20) NOT NULL DEFAULT 'LOW',
          created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await qr.query(`
        CREATE INDEX IF NOT EXISTS idx_security_audit_action
          ON mazadtn.security_audit_logs (action);
      `);
      await qr.query(`
        CREATE INDEX IF NOT EXISTS idx_security_audit_user_id
          ON mazadtn.security_audit_logs (user_id);
      `);
      await qr.query(`
        CREATE INDEX IF NOT EXISTS idx_security_audit_severity
          ON mazadtn.security_audit_logs (severity);
      `);

      this.logger.log('Security tables ready ✓');
    } catch (err) {
      this.logger.error(`Security table init failed: ${(err as Error).message}`);
    } finally {
      await qr.release();
    }
  }
}
