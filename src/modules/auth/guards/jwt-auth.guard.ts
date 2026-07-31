/**
 * JwtAuthGuard
 *
 * Extends Passport's JWT AuthGuard with @Public() support.
 * When registered as a global APP_GUARD, any route NOT decorated
 * with @Public() automatically requires a valid JWT.
 *
 * Usage:
 *   @Public()     → route is publicly accessible (no JWT required)
 *   (no decorator) → route requires valid JWT (default when used as APP_GUARD)
 */
import { ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { IS_PUBLIC_KEY } from '../../security/decorators/public.decorator';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext) {
    // Allow routes explicitly marked as public
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    // Delegate to Passport JWT validation
    return super.canActivate(context);
  }

  handleRequest(err: any, user: any) {
    if (err || !user) {
      throw err || new UnauthorizedException('Authentication required');
    }
    return user;
  }
}
