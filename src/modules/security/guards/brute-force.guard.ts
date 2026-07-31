/**
 * BruteForceGuard
 *
 * Protects authentication endpoints against brute-force / credential-stuffing attacks.
 * Applied on login routes — checks the email from the request body (or falls back
 * to the client IP) against the brute_force_tracking table before the handler runs.
 *
 * Defaults (configurable via securityConfig):
 *   - Max 5 failed attempts per identifier within a 15-minute window
 *   - Block for 30 minutes after the 5th failure
 *
 * The guard only CHECKS — recording a failure is done by the AuthService after a
 * failed login, and resetting is done after a successful login.
 */
import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { BruteForceService } from '../services/brute-force.service';

@Injectable()
export class BruteForceGuard implements CanActivate {
  private readonly logger = new Logger(BruteForceGuard.name);

  constructor(private readonly bruteForceService: BruteForceService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();

    // Prefer email as identifier (more specific than IP); fall back to IP
    const email: string | undefined = request.body?.email;
    const ip = this.resolveClientIp(request);
    const identifier = email ? email.toLowerCase().trim() : ip;

    if (!identifier) return true; // Cannot determine identifier — let handler decide

    const { blocked, remainingMinutes } =
      await this.bruteForceService.isBlocked(identifier);

    if (blocked) {
      this.logger.warn(
        `Brute-force block active for [${identifier}], ${remainingMinutes} min remaining`,
      );
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          error: 'Too Many Requests',
          message: `Account temporarily locked. Please try again in ${remainingMinutes} minute(s).`,
          retryAfterMinutes: remainingMinutes,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }

  private resolveClientIp(request: any): string {
    const xff = request.headers?.['x-forwarded-for'];
    if (xff) {
      const first = (Array.isArray(xff) ? xff[0] : xff).split(',')[0].trim();
      if (first) return first;
    }
    return (request.ip || '127.0.0.1').replace(/^::ffff:/, '');
  }
}
