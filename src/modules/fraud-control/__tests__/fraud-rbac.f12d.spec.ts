import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { RolesGuard } from '../../security/guards/roles.guard';
import { ROLES_KEY, UserRole } from '../../security/decorators/roles.decorator';
import { IS_PUBLIC_KEY } from '../../security/decorators/public.decorator';

/**
 * F1.2D — RBAC : le module Contrôle Fraude exige ADMIN / SUPER_ADMIN.
 * On vérifie le comportement du RolesGuard avec ces rôles requis.
 */
describe('Fraud Control RBAC (F1.2D)', () => {
  function guardFor(requiredRoles: UserRole[]) {
    const reflector: any = {
      getAllAndOverride: (key: string) => (key === IS_PUBLIC_KEY ? false : requiredRoles),
    };
    return new RolesGuard(reflector);
  }

  function ctxWithUser(user: any): any {
    return {
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
      getHandler: () => null,
      getClass: () => null,
    };
  }

  const required = [UserRole.ADMIN, UserRole.SUPER_ADMIN];

  it('refuse un acheteur (buyer)', () => {
    const guard = guardFor(required);
    expect(() => guard.canActivate(ctxWithUser({ role: 'buyer' }))).toThrow(ForbiddenException);
  });

  it('refuse un vendeur (seller)', () => {
    const guard = guardFor(required);
    expect(() => guard.canActivate(ctxWithUser({ role: 'seller' }))).toThrow(ForbiddenException);
  });

  it('autorise un admin', () => {
    const guard = guardFor(required);
    expect(guard.canActivate(ctxWithUser({ role: 'admin' }))).toBe(true);
  });

  it('autorise un super_admin', () => {
    const guard = guardFor(required);
    expect(guard.canActivate(ctxWithUser({ role: 'super_admin' }))).toBe(true);
  });

  it('rejette l’absence d’utilisateur (non authentifié)', () => {
    const guard = guardFor(required);
    expect(() => guard.canActivate(ctxWithUser(undefined))).toThrow(UnauthorizedException);
  });
});
