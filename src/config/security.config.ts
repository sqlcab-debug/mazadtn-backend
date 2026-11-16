import * as crypto from 'crypto';

/**
 * Security Configuration
 *
 * Central configuration object for all security-related settings.
 * Values are read from environment variables where possible, with
 * safe development defaults.
 *
 * Environment variables:
 *   JWT_SECRET              — REQUIRED in production (min 32 chars)
 *   JWT_EXPIRES_IN          — Access token expiry (default: 15m)
 *   JWT_REFRESH_EXPIRES_IN  — Refresh token expiry (default: 7d)
 *   ADMIN_IP_WHITELIST      — Comma-separated IPs (empty = disabled in dev)
 *   MFA_ENCRYPTION_KEY      — 64-char hex string for AES-256 secret encryption
 *   ALLOWED_ORIGINS         — Comma-separated allowed CORS origins
 *
 * Usage:
 *   import { securityConfig } from '@/config/security.config';
 *   const maxAttempts = securityConfig.bruteForce.maxAttempts;
 */

export const securityConfig = {
  jwt: {
    /** Short-lived access token (stateless) — keep ≤15 min */
    accessTokenExpiry: process.env.JWT_EXPIRES_IN || '15m',

    /** Long-lived refresh token — stored hashed in DB */
    refreshTokenExpiry: process.env.JWT_REFRESH_EXPIRES_IN || '7d',

    /** HMAC-SHA256 signature algorithm */
    algorithm: 'HS256' as const,

    /** Minimum secret length for security (enforced at startup) */
    minSecretLength: 32,
  },

  bruteForce: {
    /** Maximum consecutive failed attempts before blocking */
    maxAttempts: 5,

    /** Sliding window in minutes — reset counter if last attempt is older */
    windowMinutes: 15,

    /** How long (minutes) to block an identifier after maxAttempts is reached */
    blockMinutes: 30,
  },

  session: {
    /** Maximum admin session duration in minutes before forced re-auth */
    maxAdminSessionMinutes: 30,
  },

  rateLimit: {
    /** Global rate limit window in seconds */
    ttl: 60,

    /** Max requests per window (global) */
    limit: 100,

    /** Max auth requests per window (login, register, forgot password) */
    authLimit: 10,
  },

  cors: {
    /**
     * Allowed origins for CORS.
     * In production, set ALLOWED_ORIGINS env var.
     * Example: "https://mazadtn.com,https://www.mazadtn.com"
     */
    allowedOrigins: process.env.ALLOWED_ORIGINS
      ? process.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim())
      : [
          'http://localhost:5173', // Vite dev server
          'http://localhost:3000', // Next.js dev server
          'http://localhost:4200', // Angular dev server
        ],

    allowedMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],

    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Request-ID',
      'X-Forwarded-For',
      'X-User-ID',
    ],

    credentials: true,
  },

  /**
   * Admin IP whitelist.
   * Set ADMIN_IP_WHITELIST="192.168.1.10,10.0.0.5" in production.
   * If empty, whitelist is disabled (development mode).
   */
  adminIpWhitelist: process.env.ADMIN_IP_WHITELIST
    ? process.env.ADMIN_IP_WHITELIST.split(',')
        .map((ip) => ip.trim())
        .filter(Boolean)
    : [],

  mfa: {
    /**
     * AES-256-GCM encryption key for TOTP secrets.
     * Must be a 64-character hex string (32 bytes).
     * Generate: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
     */
    encryptionKey: process.env.MFA_ENCRYPTION_KEY || '',

    /** TOTP window — number of 30-second periods to allow clock drift */
    totpWindow: 1,

    /** Number of backup codes to generate */
    backupCodeCount: 10,

    /** Length of each backup code */
    backupCodeLength: 8,
  },

  passwords: {
    /** bcrypt rounds — 12 is the recommended minimum for production */
    bcryptRounds: 12,

    /** Minimum password length */
    minLength: 8,

    /** Require at least one uppercase, lowercase, digit, and special char */
    requireComplexity: true,
  },

  audit: {
    /** Schema for audit log table */
    schema: 'mazadtn',

    /** Table name for security audit logs */
    tableName: 'security_audit_logs',

    /** Retain audit logs for this many days (0 = keep forever) */
    retentionDays: 365,
  },
} as const;

// ===========================================================================
// SPRINT P0 — Hardening helpers (P0-3 / P0-4 / P0-5 / P0-6)
// All fail-fast logic is gated by isProduction() so local development keeps
// its safe defaults. None of these helpers change nominal behavior when the
// production environment variables are correctly provisioned.
// ===========================================================================

/**
 * Production-GRADE security posture detection.
 * Accepts 'production'/'prod' AND 'preprod' (managed non-prod). All security
 * fail-fast/hardening logic is gated by this function, so PREPROD inherits the
 * EXACT same security posture as PROD (JWT mandatory, MFA key required, IP mode
 * enforced, crypto-signature enforced) — never weaker (cf. Phase 5C §23, ADR-035).
 * PROD behaviour is unchanged; only 'preprod' is added (fail-CLOSED, stricter).
 * Genuine local development ('development'/'test'/'dev'/'local') stays relaxed.
 */
export function isProduction(): boolean {
  const env = (process.env.NODE_ENV || 'development').toLowerCase();
  return env === 'production' || env === 'prod' || env === 'preprod';
}

/** Parse a comma-separated env list into a normalized lowercase array. */
export function parseEnvList(value?: string): string[] {
  return (value || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

// --- P0-3 — JWT secret single source of truth -----------------------------
let _ephemeralDevJwtSecret: string | null = null;

/**
 * P0-3 — Single source of truth for the JWT signing secret.
 *  - Production: JWT_SECRET is MANDATORY and must be >= minSecretLength.
 *    Missing/short → fatal (refuse to start).
 *  - Non-production: uses the provided value, or an EPHEMERAL random secret
 *    (generated once per process, shared across all JwtModule instances) when
 *    absent — so the previous hardcoded literal 'mazadtn_local_secret_change_me'
 *    no longer exists anywhere in the source tree.
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (isProduction()) {
    if (!secret || secret.length < securityConfig.jwt.minSecretLength) {
      throw new Error(
        `[Security][P0-3] JWT_SECRET is required and must be >= ${securityConfig.jwt.minSecretLength} characters in production. Refusing to start.`,
      );
    }
    return secret;
  }
  if (secret && secret.length > 0) return secret;
  if (!_ephemeralDevJwtSecret) {
    _ephemeralDevJwtSecret = crypto.randomBytes(32).toString('hex');

    console.warn(
      '[Security][P0-3] JWT_SECRET not set — using an EPHEMERAL development secret ' +
        '(tokens are invalidated on each restart). Set JWT_SECRET in your .env.',
    );
  }
  return _ephemeralDevJwtSecret;
}

// --- P0-6 — Database credentials fail-fast --------------------------------
/**
 * P0-6 — In production every DB connection parameter must come from the
 * environment; no hardcoded fallback is allowed. In development, local
 * defaults (localhost / postgres) apply.
 */
export function validateDatabaseConfig(): void {
  if (!isProduction()) return;
  const required = ['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME'];
  const missing = required.filter((k) => !process.env[k]);
  if (missing.length > 0) {
    throw new Error(
      `[Security][P0-6] Missing required database environment variables in production: ${missing.join(
        ', ',
      )}. Refusing to start.`,
    );
  }
}

// --- P0-4 — MFA bypass policy ---------------------------------------------
export function isMfaDemoBypassEnabled(): boolean {
  return process.env.MFA_BYPASS_DEMO_ACCOUNTS === 'true';
}

/**
 * Politique d'enforcement MFA pour les rôles HUISSIER (bailiff / auctioneer /
 * huissier). Contrôlée par le flag dédié `MFA_ENFORCE_BAILIFFS`.
 *
 * - `true`  → les rôles reconnus par isBailiffRole() sont soumis au guard MFA
 *             (politique normale : 428 si MFA non activée).
 * - `false` (DÉFAUT sûr) → la MFA n'est PAS obligatoire pour les huissiers.
 *
 * IMPORTANT : ce flag N'AFFECTE JAMAIS les administrateurs (admin/super_admin),
 * qui restent toujours soumis à la MFA. Parsing strict : seule la valeur
 * exacte 'true' (après trim/lowercase) active l'enforcement ; toute autre
 * valeur (vide, '1', 'yes', 'TRUE'→ok car lowercase, undefined) reste OFF.
 */
export function isBailiffMfaEnforcementEnabled(): boolean {
  return (
    String(process.env.MFA_ENFORCE_BAILIFFS ?? 'false')
      .trim()
      .toLowerCase() === 'true'
  );
}

export function isMfaSuperAdminBypassEnabled(): boolean {
  return process.env.MFA_BYPASS_SUPER_ADMIN === 'true';
}

/** Explicit allowlist of emails permitted to bypass MFA (demo / recovery). */
export function mfaDemoBypassEmails(): string[] {
  return parseEnvList(process.env.MFA_DEMO_BYPASS_EMAILS);
}

export interface MfaBypassDecision {
  bypass: boolean;
  reason: string;
}

/**
 * P0-4 — Centralized MFA-bypass decision.
 *  - Production: a bypass is honored ONLY for an email present in the explicit
 *    MFA_DEMO_BYPASS_EMAILS allowlist. A bare MFA_BYPASS_* flag with an empty
 *    allowlist NEVER disables MFA (this removes the previous global bypass).
 *  - Non-production: the flag is sufficient (dev convenience); the allowlist is
 *    still honored when provided.
 * Callers MUST log honored bypasses at CRITICAL severity and audit them.
 */
export function evaluateMfaBypass(
  role: string,
  email?: string | null,
): MfaBypassDecision {
  const r = (role || '').toLowerCase();
  const isSuper = r === 'super_admin' || r === 'superadmin';
  const superFlag = isMfaSuperAdminBypassEnabled() && isSuper;
  const demoFlag = isMfaDemoBypassEnabled();
  if (!superFlag && !demoFlag) return { bypass: false, reason: 'no-flag' };

  const allow = mfaDemoBypassEmails();
  const e = (email || '').trim().toLowerCase();
  const emailAllowed = allow.length > 0 && !!e && allow.includes(e);

  if (isProduction()) {
    if (emailAllowed) {
      return {
        bypass: true,
        reason: superFlag
          ? 'prod-superadmin-allowlisted'
          : 'prod-demo-allowlisted',
      };
    }
    return { bypass: false, reason: 'prod-not-allowlisted' };
  }

  // Non-production
  if (allow.length > 0 && !emailAllowed) {
    return { bypass: false, reason: 'dev-not-in-allowlist' };
  }
  return { bypass: true, reason: superFlag ? 'dev-superadmin' : 'dev-demo' };
}

// --- P0-5 — Admin IP whitelist mode ---------------------------------------
export type AdminIpWhitelistMode = 'off' | 'log' | 'enforce';

/**
 * P0-5 — Resolve the admin IP whitelist enforcement mode.
 * Explicit ADMIN_IP_WHITELIST_MODE wins; otherwise 'enforce' when a whitelist
 * is configured and 'off' when it is empty (preserves legacy behavior — no
 * regression for current deployments).
 */
export function adminIpWhitelistMode(): AdminIpWhitelistMode {
  const explicit = (process.env.ADMIN_IP_WHITELIST_MODE || '')
    .trim()
    .toLowerCase();
  if (explicit === 'off' || explicit === 'log' || explicit === 'enforce') {
    return explicit;
  }
  const hasWhitelist = parseEnvList(process.env.ADMIN_IP_WHITELIST).length > 0;
  return hasWhitelist ? 'enforce' : 'off';
}

/**
 * Validate critical security configuration at startup.
 * Call this from main.ts before starting the server.
 */
export function validateSecurityConfig(): void {
  // P0-3 — JWT secret: mandatory and strong in production.
  if (isProduction()) {
    const secret = process.env.JWT_SECRET || '';
    if (secret.length < securityConfig.jwt.minSecretLength) {
      throw new Error(
        `[Security][P0-3] JWT_SECRET must be at least ${securityConfig.jwt.minSecretLength} characters in production (currently ${secret.length}). ` +
          "Generate with: node -e \"console.log(require('crypto').randomBytes(64).toString('hex'))\"",
      );
    }
  }

  // P0-6 — Database credentials must be fully provided in production.
  validateDatabaseConfig();

  // MFA encryption key — SPRINT 4.6 hardening.
  // Clé valide = 64 hex (32 octets). En PROD :
  //   - si MFA_ENCRYPTION_STRICT=true et clé absente/invalide → FAIL-FAST (refus de démarrage).
  //   - sinon → log CRITICAL (les secrets utiliseraient une clé dérivée publique).
  // Défaut OFF (MFA_ENCRYPTION_STRICT non posé) → aucun changement de démarrage : rollback = ne pas poser le flag.
  {
    const mfaKey = process.env.MFA_ENCRYPTION_KEY || '';
    const validMfaKey = /^[0-9a-fA-F]{64}$/.test(mfaKey);
    const mfaStrict = process.env.MFA_ENCRYPTION_STRICT === 'true';
    if (isProduction() && !validMfaKey) {
      if (mfaStrict) {
        throw new Error(
          '[Security][MFA] MFA_ENCRYPTION_KEY absente ou invalide (64 hex requis) en production — ' +
            'démarrage refusé (MFA_ENCRYPTION_STRICT=true). Générer : ' +
            'node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))" et stocker dans AWS Secrets Manager.',
        );
      }
      console.error(
        '[Security][MFA][CRITICAL] MFA_ENCRYPTION_KEY absente/invalide en PRODUCTION — ' +
          'les secrets TOTP seraient chiffrés avec une clé DÉRIVÉE PUBLIQUE. ' +
          'Poser MFA_ENCRYPTION_KEY (64 hex) puis MFA_ENCRYPTION_STRICT=true.',
      );
    }
  }

  // P0-5 — Admin IP whitelist mode.
  const ipMode = adminIpWhitelistMode();
  if (isProduction() && ipMode === 'off') {
    console.warn(
      '[Security][P0-5] WARNING: ADMIN_IP_WHITELIST not set and mode=off — admin routes are not IP-restricted. ' +
        'Set ADMIN_IP_WHITELIST and ADMIN_IP_WHITELIST_MODE=enforce to lock them down.',
    );
  } else if (ipMode === 'log') {
    console.warn(
      '[Security][P0-5] ADMIN_IP_WHITELIST mode=LOG — violations are logged but NOT blocked (compatibility mode).',
    );
  }

  // P0-4 — MFA bypass flags in production.
  if (
    isProduction() &&
    (isMfaDemoBypassEnabled() || isMfaSuperAdminBypassEnabled())
  ) {
    const allow = mfaDemoBypassEmails();
    if (allow.length === 0) {
      console.error(
        '[Security][P0-4][CRITICAL] An MFA bypass flag is enabled in production but MFA_DEMO_BYPASS_EMAILS is empty — ' +
          'NO account will bypass MFA. Set the allowlist to preserve intended demo access, or disable the flag.',
      );
    } else {
      console.error(
        `[Security][P0-4][CRITICAL] MFA bypass is ACTIVE in production for allow-listed emails only: ${allow.join(
          ', ',
        )}. Each bypass is audited.`,
      );
    }
  }
}
