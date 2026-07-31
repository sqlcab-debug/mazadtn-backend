/**
 * SecurityAuditService
 *
 * Centralised security event logging service.
 * All significant security events (logins, failures, admin access, MFA, etc.)
 * are persisted to the mazadtn.security_audit_logs table.
 *
 * The table is created in onModuleInit if it does not yet exist, so no
 * migration is needed for the initial rollout.
 *
 * Severity levels:
 *   LOW      — informational (normal login, token refresh)
 *   MEDIUM   — notable (MFA disabled, password change)
 *   HIGH     — potential threat (failed login, permission denied)
 *   CRITICAL — confirmed attack (brute-force block, IP violation, suspicious activity)
 */
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

export type AuditSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface SecurityEvent {
  action: string;
  userId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  details?: Record<string, any> | string | null;
  severity: AuditSeverity;
}

const TABLE_SCHEMA = 'mazadtn';
const TABLE_NAME = 'security_audit_logs';
const FULL_TABLE = `"${TABLE_SCHEMA}"."${TABLE_NAME}"`;

@Injectable()
export class SecurityAuditService implements OnModuleInit {
  private readonly logger = new Logger(SecurityAuditService.name);
  private tableReady = false;

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Create the security_audit_logs table if it does not exist.
   * Idempotent — safe to run on every startup.
   */
  async onModuleInit(): Promise<void> {
    try {
      await this.dataSource.query(`
        CREATE TABLE IF NOT EXISTS ${FULL_TABLE} (
          id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
          action      VARCHAR(128) NOT NULL,
          user_id     UUID,
          ip_address  VARCHAR(64),
          user_agent  VARCHAR(512),
          details     JSONB,
          severity    VARCHAR(16) NOT NULL DEFAULT 'LOW',
          created_at  TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT NOW()
        );
      `);

      // Index for common queries
      await this.dataSource.query(`
        CREATE INDEX IF NOT EXISTS idx_security_audit_user_id
          ON ${FULL_TABLE} (user_id);
      `);
      await this.dataSource.query(`
        CREATE INDEX IF NOT EXISTS idx_security_audit_severity
          ON ${FULL_TABLE} (severity, created_at DESC);
      `);
      await this.dataSource.query(`
        CREATE INDEX IF NOT EXISTS idx_security_audit_action
          ON ${FULL_TABLE} (action, created_at DESC);
      `);

      this.tableReady = true;
      this.logger.log(`Security audit logs table ready: ${FULL_TABLE}`);
    } catch (err) {
      this.logger.error(
        `Failed to initialise security_audit_logs table: ${(err as Error).message}`,
      );
      // Non-fatal — audit logging will be skipped if table is unavailable
    }
  }

  // ---------------------------------------------------------------------------
  // Core
  // ---------------------------------------------------------------------------

  /**
   * Persist a security event to the audit log table.
   * Failures are caught and logged to the console — never thrown — so that
   * audit errors never break application flow.
   */
  async logSecurityEvent(event: SecurityEvent): Promise<void> {
    if (!this.tableReady) {
      this.logger.warn(
        `Audit log skipped (table not ready): ${event.action} | severity=${event.severity}`,
      );
      return;
    }

    // Sanitise details — ensure no sensitive values slip through
    let detailsJson: string | null = null;
    if (event.details) {
      const sanitised =
        typeof event.details === 'string'
          ? { message: event.details }
          : event.details;
      // Never log password-like keys
      const safe = Object.fromEntries(
        Object.entries(sanitised).filter(
          ([k]) => !/(password|token|secret|key|hash)/i.test(k),
        ),
      );
      detailsJson = JSON.stringify(safe);
    }

    try {
      await this.dataSource.query(
        `INSERT INTO ${FULL_TABLE}
           (action, user_id, ip_address, user_agent, details, severity)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
        [
          event.action,
          event.userId ?? null,
          event.ipAddress ?? null,
          event.userAgent ? event.userAgent.substring(0, 512) : null,
          detailsJson,
          event.severity,
        ],
      );
    } catch (err) {
      // Log to console but never throw — audit must not break business logic
      this.logger.error(
        `Failed to write security audit log [${event.action}]: ${(err as Error).message}`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Convenience helpers
  // ---------------------------------------------------------------------------

  async logLogin(
    userId: string,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<void> {
    await this.logSecurityEvent({
      action: 'USER_LOGIN',
      userId,
      ipAddress,
      userAgent,
      severity: 'LOW',
    });
  }

  async logFailedLogin(
    identifier: string,
    ipAddress?: string,
    userAgent?: string,
    reason?: string,
  ): Promise<void> {
    await this.logSecurityEvent({
      action: 'FAILED_LOGIN',
      userId: null,
      ipAddress,
      userAgent,
      details: { identifier: identifier.substring(0, 64), reason },
      severity: 'HIGH',
    });
  }

  async logMfaAttempt(
    userId: string,
    success: boolean,
    ipAddress?: string,
  ): Promise<void> {
    await this.logSecurityEvent({
      action: success ? 'MFA_VERIFY_SUCCESS' : 'MFA_VERIFY_FAILED',
      userId,
      ipAddress,
      severity: success ? 'LOW' : 'HIGH',
    });
  }

  async logAdminAccess(
    userId: string,
    resource: string,
    ipAddress?: string,
  ): Promise<void> {
    await this.logSecurityEvent({
      action: 'ADMIN_ACCESS',
      userId,
      ipAddress,
      details: { resource },
      severity: 'MEDIUM',
    });
  }

  async logPermissionDenied(
    userId: string | null,
    resource: string,
    ipAddress?: string,
  ): Promise<void> {
    await this.logSecurityEvent({
      action: 'PERMISSION_DENIED',
      userId,
      ipAddress,
      details: { resource },
      severity: 'HIGH',
    });
  }

  async logSuspiciousActivity(
    details: Record<string, any>,
    userId?: string,
    ipAddress?: string,
  ): Promise<void> {
    await this.logSecurityEvent({
      action: 'SUSPICIOUS_ACTIVITY',
      userId,
      ipAddress,
      details,
      severity: 'CRITICAL',
    });
  }

  // ---------------------------------------------------------------------------
  // Query helpers (for audit log endpoint)
  // ---------------------------------------------------------------------------

  async getAuditLogs(options?: {
    severity?: AuditSeverity;
    action?: string;
    userId?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ logs: any[]; total: number }> {
    if (!this.tableReady) return { logs: [], total: 0 };

    const limit = Math.min(options?.limit ?? 50, 200);
    const offset = options?.offset ?? 0;

    const conditions: string[] = [];
    const params: any[] = [];
    let paramIdx = 1;

    if (options?.severity) {
      conditions.push(`severity = $${paramIdx++}`);
      params.push(options.severity);
    }
    if (options?.action) {
      conditions.push(`action = $${paramIdx++}`);
      params.push(options.action);
    }
    if (options?.userId) {
      conditions.push(`user_id = $${paramIdx++}`);
      params.push(options.userId);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const [rows, countResult] = await Promise.all([
      this.dataSource.query(
        `SELECT * FROM ${FULL_TABLE} ${where}
         ORDER BY created_at DESC
         LIMIT $${paramIdx++} OFFSET $${paramIdx}`,
        [...params, limit, offset],
      ),
      this.dataSource.query(
        `SELECT COUNT(*) AS total FROM ${FULL_TABLE} ${where}`,
        params,
      ),
    ]);

    return {
      logs: rows,
      total: parseInt(countResult[0]?.total ?? '0', 10),
    };
  }
}
