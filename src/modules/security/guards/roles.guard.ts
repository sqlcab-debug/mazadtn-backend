/**
 * RolesGuard
 *
 * Enforces role-based access control (RBAC) on routes decorated with @Roles().
 * Works in conjunction with JwtAuthGuard — the JWT guard runs first and sets
 * request.user; then RolesGuard checks if that user's role satisfies the
 * required roles.
 *
 * Behaviour:
 *  - If the route is decorated with @Public(), access is always granted.
 *  - If no @Roles() metadata is present, access is granted (route is not role-restricted).
 *  - If @Roles() is present, user.role must be in the allowed set.
 */
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ROLES_KEY, UserRole } from '../decorators/roles.decorator';
import { normalizeRole } from '../../../common/auth/role-aliases';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    // 1. Public routes bypass all role checks
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    // 2. Retrieve required roles from metadata (handler takes priority over class)
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    // 3. If no roles metadata, route is not role-restricted
    if (!requiredRoles || requiredRoles.length === 0) return true;

    // 4. Ensure a user is attached (JwtAuthGuard must run before RolesGuard)
    const request = context.switchToHttp().getRequest();
    const user = request.user;
    if (!user) {
      throw new UnauthorizedException('Authentication required');
    }

    // 5. Normalize role (lowercase + huissier/auctioneer alias → bailiff).
    //    P0-16 : source unique de vérité (common/auth/role-aliases).
    const userRole = normalizeRole(user.role) as UserRole;

    // 6. SUPER_ADMIN always passes role checks
    if (userRole === UserRole.SUPER_ADMIN) return true;

    // 7. Check if user's role is in the allowed list
    const hasRole = requiredRoles.some(
      (role) => role.toLowerCase() === userRole,
    );

    if (!hasRole) {
      throw new ForbiddenException(
        `Access denied: requires one of [${requiredRoles.join(', ')}]`,
      );
    }

    return true;
  }
}
