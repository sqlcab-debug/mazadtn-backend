/**
 * Public Decorator
 *
 * Mark a route as publicly accessible (no JWT required).
 * The JwtAuthGuard and RolesGuard both check for this flag before
 * enforcing authentication / authorization.
 *
 * Usage:
 *   @Public()
 *   @Post('login')
 *   login() {}
 */
import { SetMetadata } from '@nestjs/common';

/** Metadata key used by guards to identify public routes */
export const IS_PUBLIC_KEY = 'isPublic';

/** Decorator — sets isPublic metadata to true on the route */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
