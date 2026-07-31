/**
 * P0-16 — RBAC unification (auctioneer / huissier / bailiff).
 *
 * Garantit 100 % de compatibilité : les 3 conventions de rôle restent
 * acceptées sur les chemins de lecture/vérification, et la source unique de
 * vérité (role-aliases) est bien consommée par les constantes centralisées.
 */
import { ForbiddenException } from '@nestjs/common';
import {
  BAILIFF_CANONICAL,
  BAILIFF_ROLE_ALIASES,
  BAILIFF_ROLES_SQL_IN,
  isBailiffRole,
  normalizeRole,
} from '../../src/common/auth/role-aliases';
import { RolesGuard } from '../../src/modules/security/guards/roles.guard';
import { ROLES_KEY, UserRole } from '../../src/modules/security/decorators/roles.decorator';
import { BAILIFF_ROLES } from '../../src/modules/cancellations/enums/cancellation.enums';
import { BAILIFF_BILLING_ROLES } from '../../src/modules/bailiff-billing/enums/billing.enums';

describe('P0-16 — role aliases (source unique)', () => {
  it('normalizeRole maps every alias to the canonical bailiff', () => {
    expect(normalizeRole('auctioneer')).toBe('bailiff');
    expect(normalizeRole('huissier')).toBe('bailiff');
    expect(normalizeRole('BAILIFF')).toBe('bailiff');
    expect(normalizeRole('Auctioneer')).toBe('bailiff');
  });

  it('normalizeRole is identity (lowercased) for other roles', () => {
    expect(normalizeRole('admin')).toBe('admin');
    expect(normalizeRole('SUPERVISOR')).toBe('supervisor');
    expect(normalizeRole('')).toBe('');
    expect(normalizeRole(null)).toBe('');
    expect(normalizeRole(undefined)).toBe('');
  });

  it('isBailiffRole recognizes all aliases, rejects others', () => {
    for (const r of ['bailiff', 'huissier', 'auctioneer', 'AUCTIONEER']) {
      expect(isBailiffRole(r)).toBe(true);
    }
    for (const r of ['admin', 'seller', 'supervisor', '']) {
      expect(isBailiffRole(r)).toBe(false);
    }
  });

  it('BAILIFF_CANONICAL is bailiff and alias list is exactly the 3 conventions', () => {
    expect(BAILIFF_CANONICAL).toBe('bailiff');
    expect([...BAILIFF_ROLE_ALIASES].sort()).toEqual(
      ['auctioneer', 'bailiff', 'huissier'].sort(),
    );
  });

  it('SQL IN fragment lists the 3 aliases as quoted literals', () => {
    expect(BAILIFF_ROLES_SQL_IN).toBe("'bailiff', 'huissier', 'auctioneer'");
  });
});

describe('P0-16 — centralized constants consume the single source', () => {
  it('cancellations BAILIFF_ROLES equals the alias list', () => {
    expect([...BAILIFF_ROLES].sort()).toEqual([...BAILIFF_ROLE_ALIASES].sort());
  });

  it('billing BAILIFF_BILLING_ROLES equals the alias list', () => {
    expect([...BAILIFF_BILLING_ROLES].sort()).toEqual(
      [...BAILIFF_ROLE_ALIASES].sort(),
    );
  });
});

describe('P0-16 — RolesGuard backward compatibility', () => {
  const reflectorFor = (roles: any) =>
    ({
      getAllAndOverride: (key: string) => (key === ROLES_KEY ? roles : undefined),
    }) as any;

  const ctx = (user: any) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
      getHandler: () => ({}),
      getClass: () => ({}),
    }) as any;

  const guardRequiring = (roles: UserRole[]) =>
    new RolesGuard(reflectorFor(roles));

  it('legacy auctioneer token passes a @Roles(BAILIFF) route', () => {
    const guard = guardRequiring([UserRole.BAILIFF]);
    expect(guard.canActivate(ctx({ role: 'auctioneer' }))).toBe(true);
  });

  it('huissier and canonical bailiff also pass', () => {
    const guard = guardRequiring([UserRole.BAILIFF]);
    expect(guard.canActivate(ctx({ role: 'huissier' }))).toBe(true);
    expect(guard.canActivate(ctx({ role: 'bailiff' }))).toBe(true);
  });

  it('a non-bailiff role is denied on a BAILIFF route', () => {
    const guard = guardRequiring([UserRole.BAILIFF]);
    expect(() => guard.canActivate(ctx({ role: 'seller' }))).toThrow(
      ForbiddenException,
    );
  });

  it('super_admin always passes (bypass)', () => {
    const guard = guardRequiring([UserRole.BAILIFF]);
    expect(guard.canActivate(ctx({ role: 'super_admin' }))).toBe(true);
  });

  it('case-insensitive: AUCTIONEER token still passes', () => {
    const guard = guardRequiring([UserRole.BAILIFF]);
    expect(guard.canActivate(ctx({ role: 'AUCTIONEER' }))).toBe(true);
  });
});
