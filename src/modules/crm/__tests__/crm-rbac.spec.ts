import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { RolesGuard } from '../../security/guards/roles.guard';
import { UserRole } from '../../security/decorators/roles.decorator';
import { IS_PUBLIC_KEY } from '../../security/decorators/public.decorator';
import { CrmEnabledGuard } from '../guards/crm-enabled.guard';

/**
 * CRM MVP — RBAC + feature flag.
 * Endpoints CRM réservés ADMIN / SUPER_ADMIN ; tous les autres rôles refusés.
 */
describe('CRM RBAC (admin only)', () => {
  function guard(required: UserRole[]) {
    const reflector: any = { getAllAndOverride: (k: string) => (k === IS_PUBLIC_KEY ? false : required) };
    return new RolesGuard(reflector);
  }
  function ctx(role?: string): any {
    return {
      switchToHttp: () => ({ getRequest: () => ({ user: role ? { role } : undefined }) }),
      getHandler: () => null,
      getClass: () => null,
    };
  }
  const adminOnly = [UserRole.ADMIN, UserRole.SUPER_ADMIN];

  it('autorise admin et super_admin', () => {
    const g = guard(adminOnly);
    expect(g.canActivate(ctx('admin'))).toBe(true);
    expect(g.canActivate(ctx('super_admin'))).toBe(true);
  });

  it('refuse seller', () => {
    expect(() => guard(adminOnly).canActivate(ctx('seller'))).toThrow(ForbiddenException);
  });
  it('refuse buyer', () => {
    expect(() => guard(adminOnly).canActivate(ctx('buyer'))).toThrow(ForbiddenException);
  });
  it('refuse huissier (bailiff)', () => {
    expect(() => guard(adminOnly).canActivate(ctx('bailiff'))).toThrow(ForbiddenException);
  });
  it('refuse superviseur', () => {
    expect(() => guard(adminOnly).canActivate(ctx('supervisor'))).toThrow(ForbiddenException);
  });
});

describe('CrmEnabledGuard (feature flag)', () => {
  it('404 si CRM_ENABLED=false', () => {
    const g = new CrmEnabledGuard({ enabled: false } as any);
    expect(() => g.canActivate()).toThrow(NotFoundException);
  });
  it('passe si CRM_ENABLED=true', () => {
    const g = new CrmEnabledGuard({ enabled: true } as any);
    expect(g.canActivate()).toBe(true);
  });
});
