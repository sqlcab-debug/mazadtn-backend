/**
 * P0-4 — MFA bypass policy tests.
 *
 * In production a bypass is honored ONLY for an email present in the explicit
 * MFA_DEMO_BYPASS_EMAILS allowlist; a bare MFA_BYPASS_* flag with an empty
 * allowlist no longer disables MFA for everyone.
 */
import { evaluateMfaBypass } from '../../src/config/security.config';

const SAVED = { ...process.env };

function reset() {
  delete process.env.MFA_BYPASS_DEMO_ACCOUNTS;
  delete process.env.MFA_BYPASS_SUPER_ADMIN;
  delete process.env.MFA_DEMO_BYPASS_EMAILS;
}

describe('P0-4 — MFA bypass policy', () => {
  beforeEach(reset);
  afterEach(() => {
    process.env = { ...SAVED };
  });

  it('no bypass when no flag is set', () => {
    process.env.NODE_ENV = 'production';
    expect(evaluateMfaBypass('admin', 'demo@mazadtn.com').bypass).toBe(false);
  });

  describe('production', () => {
    beforeEach(() => {
      process.env.NODE_ENV = 'production';
    });

    it('demo flag + empty allowlist → NO bypass (global bypass removed)', () => {
      process.env.MFA_BYPASS_DEMO_ACCOUNTS = 'true';
      const d = evaluateMfaBypass('admin', 'anyone@mazadtn.com');
      expect(d.bypass).toBe(false);
      expect(d.reason).toBe('prod-not-allowlisted');
    });

    it('demo flag + email in allowlist → bypass', () => {
      process.env.MFA_BYPASS_DEMO_ACCOUNTS = 'true';
      process.env.MFA_DEMO_BYPASS_EMAILS = 'demo@mazadtn.com, other@mazadtn.com';
      expect(evaluateMfaBypass('admin', 'demo@mazadtn.com').bypass).toBe(true);
    });

    it('demo flag + email NOT in allowlist → NO bypass', () => {
      process.env.MFA_BYPASS_DEMO_ACCOUNTS = 'true';
      process.env.MFA_DEMO_BYPASS_EMAILS = 'demo@mazadtn.com';
      expect(evaluateMfaBypass('admin', 'intruder@evil.com').bypass).toBe(false);
    });

    it('email match is case-insensitive', () => {
      process.env.MFA_BYPASS_DEMO_ACCOUNTS = 'true';
      process.env.MFA_DEMO_BYPASS_EMAILS = 'demo@mazadtn.com';
      expect(evaluateMfaBypass('admin', 'DEMO@MazadTN.com').bypass).toBe(true);
    });

    it('super_admin flag honored only for allow-listed super_admin', () => {
      process.env.MFA_BYPASS_SUPER_ADMIN = 'true';
      process.env.MFA_DEMO_BYPASS_EMAILS = 'root@mazadtn.com';
      expect(evaluateMfaBypass('super_admin', 'root@mazadtn.com').bypass).toBe(true);
      expect(evaluateMfaBypass('super_admin', 'someone@else.com').bypass).toBe(false);
    });

    it('super_admin flag does not bypass for non-super roles', () => {
      process.env.MFA_BYPASS_SUPER_ADMIN = 'true';
      process.env.MFA_DEMO_BYPASS_EMAILS = 'root@mazadtn.com';
      // admin (not super) with only the super flag set
      expect(evaluateMfaBypass('admin', 'root@mazadtn.com').bypass).toBe(false);
    });
  });

  describe('development', () => {
    beforeEach(() => {
      process.env.NODE_ENV = 'development';
    });

    it('demo flag + no allowlist → bypass (dev convenience)', () => {
      process.env.MFA_BYPASS_DEMO_ACCOUNTS = 'true';
      expect(evaluateMfaBypass('admin', 'whoever@local').bypass).toBe(true);
    });

    it('demo flag + allowlist set + email not in → NO bypass', () => {
      process.env.MFA_BYPASS_DEMO_ACCOUNTS = 'true';
      process.env.MFA_DEMO_BYPASS_EMAILS = 'demo@local';
      expect(evaluateMfaBypass('admin', 'other@local').bypass).toBe(false);
    });
  });
});
