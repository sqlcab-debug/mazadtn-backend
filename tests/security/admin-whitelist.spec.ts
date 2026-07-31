/**
 * P0-5 — Admin IP whitelist mode tests (off | log | enforce) + anti-lockout.
 */
import { ForbiddenException } from '@nestjs/common';
import { adminIpWhitelistMode } from '../../src/config/security.config';
import { IpWhitelistGuard } from '../../src/modules/security/guards/ip-whitelist.guard';

const SAVED = { ...process.env };

function reset() {
  delete process.env.ADMIN_IP_WHITELIST;
  delete process.env.ADMIN_IP_WHITELIST_MODE;
}

/** Minimal ExecutionContext stub. */
function ctx(path: string, ip = '9.9.9.9', headers: Record<string, any> = {}): any {
  const req = { path, ip, headers };
  return { switchToHttp: () => ({ getRequest: () => req }) };
}

describe('P0-5 — Admin IP whitelist', () => {
  beforeEach(reset);
  afterEach(() => {
    process.env = { ...SAVED };
  });

  describe('adminIpWhitelistMode()', () => {
    it('honors explicit mode', () => {
      process.env.ADMIN_IP_WHITELIST_MODE = 'log';
      expect(adminIpWhitelistMode()).toBe('log');
      process.env.ADMIN_IP_WHITELIST_MODE = 'enforce';
      expect(adminIpWhitelistMode()).toBe('enforce');
      process.env.ADMIN_IP_WHITELIST_MODE = 'off';
      expect(adminIpWhitelistMode()).toBe('off');
    });

    it('defaults to off when whitelist empty', () => {
      expect(adminIpWhitelistMode()).toBe('off');
    });

    it('defaults to enforce when whitelist set', () => {
      process.env.ADMIN_IP_WHITELIST = '10.0.0.1';
      expect(adminIpWhitelistMode()).toBe('enforce');
    });
  });

  describe('IpWhitelistGuard', () => {
    it('OFF mode allows everything', () => {
      process.env.ADMIN_IP_WHITELIST_MODE = 'off';
      const guard = new IpWhitelistGuard();
      expect(guard.canActivate(ctx('/api/admin/users'))).toBe(true);
    });

    it('ENFORCE blocks a non-whitelisted IP on admin path', () => {
      process.env.ADMIN_IP_WHITELIST = '10.0.0.1';
      process.env.ADMIN_IP_WHITELIST_MODE = 'enforce';
      const guard = new IpWhitelistGuard();
      expect(() => guard.canActivate(ctx('/api/admin/users', '8.8.8.8'))).toThrow(
        ForbiddenException,
      );
    });

    it('ENFORCE allows a whitelisted IP', () => {
      process.env.ADMIN_IP_WHITELIST = '10.0.0.1';
      process.env.ADMIN_IP_WHITELIST_MODE = 'enforce';
      const guard = new IpWhitelistGuard();
      expect(guard.canActivate(ctx('/api/admin/users', '10.0.0.1'))).toBe(true);
    });

    it('ENFORCE ignores non-admin paths', () => {
      process.env.ADMIN_IP_WHITELIST = '10.0.0.1';
      process.env.ADMIN_IP_WHITELIST_MODE = 'enforce';
      const guard = new IpWhitelistGuard();
      expect(guard.canActivate(ctx('/api/catalogue', '8.8.8.8'))).toBe(true);
    });

    it('LOG mode does NOT block a non-whitelisted IP', () => {
      process.env.ADMIN_IP_WHITELIST = '10.0.0.1';
      process.env.ADMIN_IP_WHITELIST_MODE = 'log';
      const guard = new IpWhitelistGuard();
      expect(guard.canActivate(ctx('/api/admin/users', '8.8.8.8'))).toBe(true);
    });

    it('anti-lockout: ENFORCE + empty whitelist degrades to non-blocking', () => {
      process.env.ADMIN_IP_WHITELIST_MODE = 'enforce';
      delete process.env.ADMIN_IP_WHITELIST;
      const guard = new IpWhitelistGuard();
      // Should NOT throw despite enforce, because whitelist is empty.
      expect(guard.canActivate(ctx('/api/admin/users', '8.8.8.8'))).toBe(true);
    });

    it('resolves client IP from X-Forwarded-For', () => {
      process.env.ADMIN_IP_WHITELIST = '203.0.113.5';
      process.env.ADMIN_IP_WHITELIST_MODE = 'enforce';
      const guard = new IpWhitelistGuard();
      expect(
        guard.canActivate(
          ctx('/api/admin/users', '8.8.8.8', {
            'x-forwarded-for': '203.0.113.5, 10.0.0.9',
          }),
        ),
      ).toBe(true);
    });
  });
});
