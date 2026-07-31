/**
 * P0-3 — JWT secret fail-fast tests.
 *
 * Verifies that the hardcoded fallback secret is gone and that production
 * refuses to start without a strong JWT_SECRET, while development keeps a
 * working (ephemeral) secret.
 */
import {
  getJwtSecret,
  isProduction,
  validateSecurityConfig,
} from '../../src/config/security.config';

const SAVED = { ...process.env };

describe('P0-3 — JWT secret hardening', () => {
  afterEach(() => {
    process.env = { ...SAVED };
  });

  describe('isProduction()', () => {
    it('treats both "production" and "prod" as production', () => {
      process.env.NODE_ENV = 'production';
      expect(isProduction()).toBe(true);
      process.env.NODE_ENV = 'prod';
      expect(isProduction()).toBe(true);
    });

    it('treats other values as non-production', () => {
      process.env.NODE_ENV = 'development';
      expect(isProduction()).toBe(false);
      process.env.NODE_ENV = 'test';
      expect(isProduction()).toBe(false);
    });
  });

  describe('getJwtSecret() — production', () => {
    it('throws when JWT_SECRET is absent in production', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.JWT_SECRET;
      expect(() => getJwtSecret()).toThrow(/JWT_SECRET is required/i);
    });

    it('throws when JWT_SECRET is too short (<32) in production', () => {
      process.env.NODE_ENV = 'production';
      process.env.JWT_SECRET = 'short-secret';
      expect(() => getJwtSecret()).toThrow(/>= 32/);
    });

    it('returns the secret when valid in production', () => {
      process.env.NODE_ENV = 'production';
      const strong = 'a'.repeat(64);
      process.env.JWT_SECRET = strong;
      expect(getJwtSecret()).toBe(strong);
    });

    it('never returns the legacy hardcoded fallback', () => {
      process.env.NODE_ENV = 'production';
      process.env.JWT_SECRET = 'x'.repeat(40);
      expect(getJwtSecret()).not.toBe('mazadtn_local_secret_change_me');
    });
  });

  describe('getJwtSecret() — development', () => {
    it('returns the provided secret even if short (dev convenience)', () => {
      process.env.NODE_ENV = 'development';
      process.env.JWT_SECRET = 'dev-secret';
      expect(getJwtSecret()).toBe('dev-secret');
    });

    it('generates a stable ephemeral secret when absent in dev', () => {
      process.env.NODE_ENV = 'development';
      delete process.env.JWT_SECRET;
      const a = getJwtSecret();
      const b = getJwtSecret();
      expect(a).toBeTruthy();
      expect(a).toBe(b); // shared across calls (so all JwtModule instances agree)
      expect(a).not.toBe('mazadtn_local_secret_change_me');
    });
  });

  describe('validateSecurityConfig()', () => {
    it('throws in production when JWT_SECRET missing', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.JWT_SECRET;
      // DB vars present so the failure is attributable to JWT, not DB
      process.env.DB_HOST = 'h';
      process.env.DB_USER = 'u';
      process.env.DB_PASSWORD = 'p';
      process.env.DB_NAME = 'n';
      expect(() => validateSecurityConfig()).toThrow(/JWT_SECRET/);
    });

    it('does not throw in development without JWT_SECRET', () => {
      process.env.NODE_ENV = 'development';
      delete process.env.JWT_SECRET;
      expect(() => validateSecurityConfig()).not.toThrow();
    });
  });
});
