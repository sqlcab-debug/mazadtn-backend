/**
 * P0-6 — Database credential fail-fast tests.
 *
 * In production every DB connection parameter must come from the environment;
 * no hardcoded fallback is allowed. In development, local defaults apply and
 * validation is a no-op.
 */
import { validateDatabaseConfig } from '../../src/config/security.config';
import { typeOrmConfig } from '../../src/config/typeorm.config';

const SAVED = { ...process.env };

function clearDbEnv() {
  delete process.env.DB_HOST;
  delete process.env.DB_USER;
  delete process.env.DB_PASSWORD;
  delete process.env.DB_NAME;
}

describe('P0-6 — Database credentials hardening', () => {
  afterEach(() => {
    process.env = { ...SAVED };
  });

  describe('validateDatabaseConfig()', () => {
    it('is a no-op in development (no throw even if vars absent)', () => {
      process.env.NODE_ENV = 'development';
      clearDbEnv();
      expect(() => validateDatabaseConfig()).not.toThrow();
    });

    it('does not throw in production when all DB vars are set', () => {
      process.env.NODE_ENV = 'production';
      process.env.DB_HOST = 'db.internal';
      process.env.DB_USER = 'app';
      process.env.DB_PASSWORD = 'strong-pass';
      process.env.DB_NAME = 'mazadtn';
      expect(() => validateDatabaseConfig()).not.toThrow();
    });

    it('throws in production when DB_PASSWORD is missing', () => {
      process.env.NODE_ENV = 'production';
      process.env.DB_HOST = 'db.internal';
      process.env.DB_USER = 'app';
      delete process.env.DB_PASSWORD;
      process.env.DB_NAME = 'mazadtn';
      expect(() => validateDatabaseConfig()).toThrow(/DB_PASSWORD/);
    });

    it('lists every missing variable in production', () => {
      process.env.NODE_ENV = 'production';
      clearDbEnv();
      expect(() => validateDatabaseConfig()).toThrow(
        /DB_HOST.*DB_USER.*DB_PASSWORD.*DB_NAME/,
      );
    });
  });

  describe('typeorm.config.ts', () => {
    it('no longer contains the leaked production credentials', () => {
      // Sensitive literals must be gone from the compiled config.
      expect(typeOrmConfig.password).not.toBe('!!Mo97678514@@');
      expect(typeOrmConfig.host).not.toBe('192.168.55.61');
    });
  });
});
