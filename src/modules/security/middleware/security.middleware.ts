/**
 * SecurityMiddleware
 *
 * Applied globally (or to specific routes) to:
 *  1. Add security HTTP response headers (CSP, HSTS, X-Frame-Options, etc.)
 *  2. Inject a unique X-Request-ID into every request/response.
 *  3. Log all incoming requests with method, path, IP, userId, and latency.
 *
 * Helmet integration:
 *   If the `helmet` package is installed (npm i helmet), it is used for
 *   header injection. Otherwise, headers are set manually.
 *   Install: npm i helmet @types/helmet
 */
import {
  Injectable,
  Logger,
  NestMiddleware,
} from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import * as crypto from 'crypto';
import { JwtService } from '@nestjs/jwt';

// Try to use helmet if available
let helmet: any;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  helmet = require('helmet');
} catch {
  helmet = null;
}

@Injectable()
export class SecurityMiddleware implements NestMiddleware {
  private readonly logger = new Logger('HTTP');

  constructor(private readonly jwtService: JwtService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const startTime = Date.now();
    const requestId = crypto.randomUUID();

    // Attach request ID to request and response
    (req as any).requestId = requestId;
    res.setHeader('X-Request-ID', requestId);

    // ---------------------------------------------------------------------------
    // Security headers
    // ---------------------------------------------------------------------------
    if (helmet) {
      // Use helmet middleware inline
      helmet({
        contentSecurityPolicy: {
          directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", 'data:', 'https:'],
            connectSrc: ["'self'"],
            fontSrc: ["'self'"],
            objectSrc: ["'none'"],
            frameSrc: ["'none'"],
          },
        },
        hsts: {
          maxAge: 31536000,
          includeSubDomains: true,
          preload: true,
        },
      })(req, res, () => {}); // Apply helmet, then continue with our middleware
    } else {
      // Manual security headers (fallback)
      this.setSecurityHeaders(res);
    }

    // ---------------------------------------------------------------------------
    // Request logging
    // ---------------------------------------------------------------------------
    const ip = this.resolveIp(req);
    const userId = this.extractUserId(req);

    // Log on response finish (after handler) to include status & latency
    res.on('finish', () => {
      const latency = Date.now() - startTime;
      const logLevel =
        res.statusCode >= 500
          ? 'error'
          : res.statusCode >= 400
            ? 'warn'
            : 'log';

      const message =
        `${req.method} ${req.path} ${res.statusCode} ` +
        `[ip=${ip}] [user=${userId ?? 'anon'}] ` +
        `[reqId=${requestId}] [${latency}ms]`;

      this.logger[logLevel](message);
    });

    next();
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private setSecurityHeaders(res: Response): void {
    // Prevent MIME-type sniffing
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Prevent clickjacking
    res.setHeader('X-Frame-Options', 'DENY');
    // Basic XSS protection (legacy browsers)
    res.setHeader('X-XSS-Protection', '1; mode=block');
    // HSTS (1 year, include subdomains)
    res.setHeader(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains; preload',
    );
    // Hide server technology
    res.removeHeader('X-Powered-By');
    res.setHeader('Server', 'MazadTN');
    // Referrer policy
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    // Permissions policy
    res.setHeader(
      'Permissions-Policy',
      'geolocation=(), microphone=(), camera=()',
    );
    // Cache control for API responses
    res.setHeader(
      'Cache-Control',
      'no-store, no-cache, must-revalidate, proxy-revalidate',
    );
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    // Content Security Policy
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: https:",
        "connect-src 'self'",
        "font-src 'self'",
        "object-src 'none'",
        "frame-src 'none'",
        'upgrade-insecure-requests',
      ].join('; '),
    );
  }

  private resolveIp(req: Request): string {
    const xff = req.headers['x-forwarded-for'];
    if (xff) {
      const first = (Array.isArray(xff) ? xff[0] : xff).split(',')[0].trim();
      if (first) return first;
    }
    return (req.ip || '').replace(/^::ffff:/, '') || 'unknown';
  }

  private extractUserId(req: Request): string | null {
    try {
      const authHeader = req.headers.authorization || '';
      if (!authHeader.startsWith('Bearer ')) return null;
      const token = authHeader.slice(7);
      const decoded = this.jwtService.decode(token) as any;
      return decoded?.sub ?? null;
    } catch {
      return null;
    }
  }
}
