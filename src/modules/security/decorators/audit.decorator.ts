/**
 * AuditAction Decorator
 *
 * Attach an audit action string to a route handler so that interceptors
 * or middleware can pick it up and log the corresponding security event.
 *
 * Usage:
 *   @AuditAction('USER_LOGIN')
 *   @Post('login')
 *   login() {}
 *
 * The SecurityAuditService reads this metadata to determine which action
 * to record in the security_audit_logs table.
 */
import { SetMetadata } from '@nestjs/common';

/** Metadata key used by audit interceptors */
export const AUDIT_ACTION_KEY = 'auditAction';

/**
 * Predefined audit actions — extend as needed.
 * Keep names UPPER_SNAKE_CASE for consistency with security standards.
 */
export type AuditActionType =
  | 'USER_LOGIN'
  | 'USER_LOGOUT'
  | 'USER_REGISTER'
  | 'PASSWORD_CHANGE'
  | 'PASSWORD_RESET'
  | 'MFA_SETUP'
  | 'MFA_VERIFY'
  | 'MFA_DISABLE'
  | 'MFA_BACKUP_CODE_USED'
  | 'TOKEN_REFRESH'
  | 'TOKEN_REVOKE'
  | 'ADMIN_ACCESS'
  | 'PERMISSION_DENIED'
  | 'SUSPICIOUS_ACTIVITY'
  | 'ADMIN_AUDIT_LOG_VIEW'
  | string; // allow custom strings for extensibility

/** Decorator — sets auditAction metadata on the route */
export const AuditAction = (action: AuditActionType) =>
  SetMetadata(AUDIT_ACTION_KEY, action);
