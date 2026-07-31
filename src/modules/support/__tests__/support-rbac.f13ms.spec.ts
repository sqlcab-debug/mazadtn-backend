import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { RolesGuard } from '../../security/guards/roles.guard';
import { UserRole } from '../../security/decorators/roles.decorator';
import { IS_PUBLIC_KEY } from '../../security/decorators/public.decorator';

/**
 * F1.3 multi-espaces — RBAC des 4 rôles (RG-010/011/012/013).
 * Endpoints espaces : seller / bailiff / supervisor (+ admin). Acheteur exclu.
 */
describe('Support multi-espaces RBAC (F1.3)', () => {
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

  const spaceRoles = [UserRole.SELLER, UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN];

  it('autorise seller / bailiff / supervisor sur les endpoints espaces', () => {
    const g = guard(spaceRoles);
    expect(g.canActivate(ctx('seller'))).toBe(true);
    expect(g.canActivate(ctx('bailiff'))).toBe(true);
    expect(g.canActivate(ctx('supervisor'))).toBe(true);
  });

  it('autorise admin / super_admin', () => {
    const g = guard(spaceRoles);
    expect(g.canActivate(ctx('admin'))).toBe(true);
    expect(g.canActivate(ctx('super_admin'))).toBe(true);
  });

  it('refuse un acheteur (buyer)', () => {
    const g = guard(spaceRoles);
    expect(() => g.canActivate(ctx('buyer'))).toThrow(ForbiddenException);
  });

  it('endpoints admin (statut/assign/priorité) : refuse seller/bailiff/supervisor', () => {
    const g = guard([UserRole.ADMIN, UserRole.SUPER_ADMIN]);
    expect(() => g.canActivate(ctx('seller'))).toThrow(ForbiddenException);
    expect(() => g.canActivate(ctx('bailiff'))).toThrow(ForbiddenException);
    expect(() => g.canActivate(ctx('supervisor'))).toThrow(ForbiddenException);
    expect(g.canActivate(ctx('admin'))).toBe(true);
  });

  it('rejette l’absence d’utilisateur', () => {
    const g = guard(spaceRoles);
    expect(() => g.canActivate(ctx(undefined))).toThrow(UnauthorizedException);
  });
});
