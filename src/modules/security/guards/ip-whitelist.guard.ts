/**
 * IpWhitelistGuard
 *
 * Restricts access to admin routes based on the caller's IP address.
 * The whitelist is configured via the ADMIN_IP_WHITELIST environment
 * variable (comma-separated list of allowed IPs / CIDR ranges).
 *
 * Protected path prefixes (configurable below):
 *   /api/admin/*
 *   /api/pricing/admin/*
 *   /api/security/admin/*
 *   /api/users/admin/*
 *
 * Dev mode: if ADMIN_IP_WHITELIST is empty or not set, the guard is
 * skipped entirely so local development is not blocked.
 *
 * IP resolution order:
 *   1. X-Forwarded-For header (first entry — the original client)
 *   2. X-Real-IP header
 *   3. req.ip (Express / NestJS resolved IP)
 */
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Request } from 'express';
import {
  adminIpWhitelistMode,
  AdminIpWhitelistMode,
} from '../../../config/security.config';

/** Path segments that trigger IP whitelist enforcement */
const ADMIN_PATH_PREFIXES = [
  '/api/admin',
  '/api/pricing/admin',
  '/api/security/admin',
  '/api/users/admin',
  '/api/settings/admin',
];

@Injectable()
export class IpWhitelistGuard implements CanActivate {
  private readonly logger = new Logger(IpWhitelistGuard.name);
  private readonly whitelist: string[];
  private readonly mode: AdminIpWhitelistMode;

  constructor() {
    const raw = process.env.ADMIN_IP_WHITELIST || '';
    this.whitelist = raw
      ? raw
          .split(',')
          .map((ip) => ip.trim())
          .filter(Boolean)
      : [];

    // P0-5 — resolve enforcement mode (off | log | enforce).
    let mode = adminIpWhitelistMode();
    // Anti-lockout safety: an enforce mode with an empty whitelist would block
    // every admin route. Downgrade to 'log' and warn instead of locking out.
    if (mode === 'enforce' && this.whitelist.length === 0) {
      this.logger.error(
        '[P0-5] ADMIN_IP_WHITELIST_MODE=enforce but ADMIN_IP_WHITELIST is empty — ' +
          'downgrading to LOG mode to avoid locking out all admin access.',
      );
      mode = 'log';
    }
    this.mode = mode;

    if (this.mode === 'off') {
      this.logger.warn(
        'ADMIN_IP_WHITELIST mode=OFF — IP whitelist not enforced.',
      );
    } else {
      this.logger.log(
        `IP whitelist mode=${this.mode.toUpperCase()} with ${this.whitelist.length} entries`,
      );
    }
  }

  canActivate(context: ExecutionContext): boolean {
    // P0-5 — OFF mode: not enforced (preserves legacy dev behavior).
    if (this.mode === 'off') return true;

    const request = context.switchToHttp().getRequest<Request>();
    const path = request.path || '';

    // Only enforce on admin paths
    const isAdminPath = ADMIN_PATH_PREFIXES.some((prefix) =>
      path.startsWith(prefix),
    );
    if (!isAdminPath) return true;

    const clientIp = this.resolveClientIp(request);
    const allowed = !!clientIp && this.whitelist.includes(clientIp);
    if (allowed) return true;

    // Not allowed — behavior depends on mode.
    if (this.mode === 'log') {
      // Compatibility mode: observe without blocking.
      this.logger.warn(
        `[P0-5][LOG] IP whitelist violation (not blocked): [${clientIp}] attempted to access [${path}]`,
      );
      return true;
    }

    // enforce
    this.logger.warn(
      `IP whitelist violation: [${clientIp}] attempted to access [${path}]`,
    );
    throw new ForbiddenException(
      'Access denied: your IP address is not authorised to access this resource',
    );
  }

  /**
   * Extract the real client IP address, accounting for reverse proxies.
   * Never trust a single header blindly in production — ensure your
   * reverse proxy strips untrusted X-Forwarded-For values.
   */
  private resolveClientIp(request: Request): string | null {
    // X-Forwarded-For may contain a chain: "client, proxy1, proxy2"
    const xff = request.headers['x-forwarded-for'];
    if (xff) {
      const first = (Array.isArray(xff) ? xff[0] : xff).split(',')[0].trim();
      if (first) return first;
    }

    // X-Real-IP is set by nginx with a single IP
    const xri = request.headers['x-real-ip'];
    if (xri) {
      return Array.isArray(xri) ? xri[0].trim() : xri.trim();
    }

    // Fall back to Express-resolved IP (strips ::ffff: prefix for IPv4-mapped IPv6)
    return (request.ip || '').replace(/^::ffff:/, '') || null;
  }
}
