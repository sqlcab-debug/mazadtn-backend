import { Injectable } from '@nestjs/common';
import { SecurityContext } from './dto/security-context';

/**
 * SPRINT 6 — Construit un SecurityContext à partir de la requête HTTP.
 *
 * RÈGLE D'OR : ne JAMAIS échouer (fail-open) et ne JAMAIS faire d'IO coûteuse
 * dans le chemin chaud (pas de lookup DB, pas d'appel externe) → garde < 20 ms.
 * Les champs nécessitant la DB (kyc, mfaEnabled, accountAge…) restent nuls en V1
 * monitor (les règles correspondantes ne se déclenchent simplement pas).
 */
@Injectable()
export class SecurityContextBuilder {
  build(req: any): SecurityContext {
    try {
      const u = req?.user || {};
      const headers = req?.headers || {};
      const fwd = headers['x-forwarded-for'];
      const ip =
        req?.ip ||
        (Array.isArray(fwd)
          ? fwd[0]
          : typeof fwd === 'string'
            ? fwd.split(',')[0].trim()
            : null) ||
        null;
      const country =
        (headers['cf-ipcountry'] as string) ||
        (headers['x-vercel-ip-country'] as string) ||
        null;
      return {
        userId: u.sub || u.id || null,
        role: u.role || null,
        ip,
        route: String(req?.originalUrl || req?.url || '').split('?')[0],
        method: String(req?.method || 'GET').toUpperCase(),
        userAgent: (headers['user-agent'] as string) || null,
        country,
        // Réputation IP non résolue dans le hot path (monitor V1) — Sprint dédié.
        isVpn: null,
        isProxy: null,
        isTor: null,
        isDatacenter: null,
        failedLoginCount: null,
        apiCallCount: null,
        accountAgeDays: null,
        emailVerified: typeof u.email_verified === 'boolean' ? u.email_verified : null,
        phoneVerified: null,
        kycStatus: null,
        mfaEnabled: null, // pas de lookup DB ici (perf + fail-open)
        suspectedMultiAccount: null,
        suspectedCollusion: null,
        whitelisted: null,
        blocked: null,
        metadata: { eventType: 'SECURITY_GUARD_TRIGGERED', source: 'guard' },
      };
    } catch {
      // Fail-open : contexte minimal valide.
      return {
        route: String(req?.url || '').split('?')[0] || '/',
        method: String(req?.method || 'GET').toUpperCase(),
        metadata: { eventType: 'SECURITY_GUARD_TRIGGERED', source: 'guard' },
      } as SecurityContext;
    }
  }
}
