import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import * as crypto from 'crypto';

/**
 * SPRINT 4 — Cloudflare Turnstile en mode SOFT (validation serveur).
 *
 * - Secret UNIQUEMENT backend ; jamais loggé, jamais exposé au frontend.
 * - Désactivé par défaut : si `TURNSTILE_*_ENABLED=false`, comportement = no-op
 *   (flux login/register/forgot inchangé).
 * - Aucun trust frontend : le token est revérifié auprès de Cloudflare.
 * - Journalisation best-effort dans `security_events` (INSERT brut, jamais bloquant,
 *   PII hachée/masquée, token JAMAIS stocké). Pas de couplage à SecurityEngineModule.
 */
export type TurnstileRoute = 'login' | 'register' | 'forgot_password';

export type TurnstileStatus =
  | 'SKIPPED_DISABLED'
  | 'REQUIRED'
  | 'SUCCESS'
  | 'FAILED'
  | 'STALE_ALLOWED'
  | 'API_ERROR'
  | 'FAIL_OPEN_ALLOWED'
  | 'CONFIG_ERROR';

// 'stale' = token expiré OU déjà utilisé (Cloudflare 'timeout-or-duplicate').
// C'est le cas d'un HUMAIN lent ou qui réessaie après un échec, pas d'un bot :
// un vrai token de bot est malformé/invalide → 'failed'.
export type VerifyResult =
  | 'success'
  | 'failed'
  | 'stale'
  | 'api_error'
  | 'not_called';

export type OutcomeAction =
  | 'allow'
  | 'throw_required'
  | 'throw_failed'
  | 'throw_config'
  | 'throw_api';

export interface TurnstileOutcome {
  status: TurnstileStatus;
  action: OutcomeAction;
}

/**
 * Décision PURE (sans IO) — testable sans réseau ni DB.
 * routeEnabled=false → no-op (skipped). Sinon : config → token → résultat verify.
 */
export function evaluateTurnstileOutcome(params: {
  routeEnabled: boolean;
  hasSecret: boolean;
  hasToken: boolean;
  verify: VerifyResult;
  failOpen: boolean;
}): TurnstileOutcome {
  if (!params.routeEnabled) return { status: 'SKIPPED_DISABLED', action: 'allow' };
  if (!params.hasSecret) return { status: 'CONFIG_ERROR', action: 'throw_config' };
  // Token absent : en mode fail-open (soft, TURNSTILE_FAIL_OPEN=true) on LAISSE PASSER
  // les internautes dont le widget n'a pas pu produire de token (bloqueur, réseau,
  // extension) — Turnstile reste actif et valide les tokens présents (les bots au
  // token invalide sont toujours bloqués via 'throw_failed'). En mode strict
  // (fail-open=false), comportement inchangé : on exige le token.
  if (!params.hasToken)
    return params.failOpen
      ? { status: 'FAIL_OPEN_ALLOWED', action: 'allow' }
      : { status: 'REQUIRED', action: 'throw_required' };
  if (params.verify === 'success') return { status: 'SUCCESS', action: 'allow' };
  if (params.verify === 'failed') return { status: 'FAILED', action: 'throw_failed' };
  // Token périmé / déjà utilisé ('timeout-or-duplicate') : signal d'un humain lent
  // ou qui réessaie, PAS d'un bot. En fail-open on laisse passer (loggé STALE_ALLOWED) —
  // cohérent avec le fait qu'un internaute SANS token passe déjà. En mode strict,
  // comportement inchangé : on bloque comme un échec classique.
  if (params.verify === 'stale')
    return params.failOpen
      ? { status: 'STALE_ALLOWED', action: 'allow' }
      : { status: 'FAILED', action: 'throw_failed' };
  // api_error / timeout réseau
  return params.failOpen
    ? { status: 'FAIL_OPEN_ALLOWED', action: 'allow' }
    : { status: 'API_ERROR', action: 'throw_api' };
}

@Injectable()
export class TurnstileService {
  private readonly logger = new Logger(TurnstileService.name);
  private readonly VERIFY_URL =
    'https://challenges.cloudflare.com/turnstile/v0/siteverify';

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  // ── Configuration (env, lue à chaud — défauts sûrs OFF) ──
  private bool(v: string | undefined, def = false): boolean {
    if (v == null || v === '') return def;
    return v === 'true' || v === '1';
  }
  get globalEnabled(): boolean {
    return this.bool(process.env.TURNSTILE_ENABLED, false);
  }
  private get secret(): string {
    return process.env.TURNSTILE_SECRET_KEY || '';
  }
  get failOpen(): boolean {
    return this.bool(process.env.TURNSTILE_FAIL_OPEN, false);
  }
  get timeoutMs(): number {
    const n = parseInt(process.env.TURNSTILE_TIMEOUT_MS || '3000', 10);
    return Number.isFinite(n) && n > 0 ? n : 3000;
  }
  routeEnabled(route: TurnstileRoute): boolean {
    if (!this.globalEnabled) return false;
    switch (route) {
      case 'login':
        return this.bool(process.env.TURNSTILE_LOGIN_ENABLED, false);
      case 'register':
        return this.bool(process.env.TURNSTILE_REGISTER_ENABLED, false);
      case 'forgot_password':
        return this.bool(process.env.TURNSTILE_FORGOT_PASSWORD_ENABLED, false);
      default:
        return false;
    }
  }

  /**
   * Point d'entrée appelé par le flux auth. Ne lève QUE des erreurs contrôlées
   * (400/503). Si la route est désactivée → retourne sans rien faire.
   */
  async ensure(
    route: TurnstileRoute,
    token: string | undefined | null,
    req: any,
  ): Promise<{ status: TurnstileStatus }> {
    // Turnstile globalement désactivé (défaut) : NO-OP TOTAL, aucune IO, aucun log
    // → comportement strictement identique à avant l'intégration.
    if (!this.globalEnabled) {
      return { status: 'SKIPPED_DISABLED' };
    }

    const routeEnabled = this.routeEnabled(route);
    const hasSecret = this.secret.length > 0;
    const hasToken = typeof token === 'string' && token.trim().length > 0;

    let verify: VerifyResult = 'not_called';
    let cfCodes: string[] = [];
    if (routeEnabled && hasSecret && hasToken) {
      const v = await this.verifyRemote(token as string, this.extractIp(req));
      verify = v.result;
      cfCodes = v.codes;
    }

    const outcome = evaluateTurnstileOutcome({
      routeEnabled,
      hasSecret,
      hasToken,
      verify,
      failOpen: this.failOpen,
    });

    // Journalisation best-effort (jamais bloquante). On stocke les error-codes
    // Cloudflare (motif exact de l'échec) pour pouvoir diagnostiquer a posteriori.
    await this.log(outcome.status, route, req, cfCodes);

    switch (outcome.action) {
      case 'allow':
        return { status: outcome.status };
      case 'throw_required':
        throw new BadRequestException({
          message: 'Veuillez valider la vérification anti-robot.',
          code: 'TURNSTILE_REQUIRED',
        });
      case 'throw_failed':
        throw new BadRequestException({
          message: 'La vérification anti-robot a échoué, merci de réessayer.',
          code: 'TURNSTILE_FAILED',
        });
      case 'throw_config':
        this.logger.error(
          `[Turnstile] route '${route}' activée mais TURNSTILE_SECRET_KEY absent`,
        );
        throw new ServiceUnavailableException({
          message: 'Protection anti-robot momentanément indisponible.',
          code: 'TURNSTILE_CONFIG',
        });
      case 'throw_api':
        throw new ServiceUnavailableException({
          message:
            'Impossible de vérifier la protection anti-robot pour le moment.',
          code: 'TURNSTILE_API_ERROR',
        });
    }
  }

  /**
   * Vérifie le token auprès de Cloudflare (timeout protégé). Protected pour test.
   * Retourne le résultat ET les error-codes bruts de Cloudflare (pour diagnostic).
   */
  protected async verifyRemote(
    token: string,
    ip: string | null,
  ): Promise<{ result: VerifyResult; codes: string[] }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const params = new URLSearchParams();
      params.set('secret', this.secret);
      params.set('response', token);
      if (ip) params.set('remoteip', ip);
      const res = await fetch(this.VERIFY_URL, {
        method: 'POST',
        body: params,
        signal: controller.signal,
      });
      if (!res.ok) return { result: 'api_error', codes: [`http_${res.status}`] };
      const data: any = await res.json();
      if (data && data.success === true) return { result: 'success', codes: [] };
      // Distinguer un token périmé/réutilisé (humain) d'un token invalide (bot).
      const codes: string[] = Array.isArray(data?.['error-codes'])
        ? data['error-codes']
        : [];
      if (codes.includes('timeout-or-duplicate')) return { result: 'stale', codes };
      return { result: 'failed', codes };
    } catch (e: any) {
      // timeout / réseau / abort → API indisponible
      this.logger.warn(`[Turnstile] verify API error (non bloquant): ${e?.message}`);
      return { result: 'api_error', codes: ['fetch_error'] };
    } finally {
      clearTimeout(timer);
    }
  }

  // ── Helpers PII (jamais d'IP/UA en clair) ──
  private hash(v?: string | null): string | null {
    return v ? crypto.createHash('sha256').update(String(v)).digest('hex') : null;
  }
  private maskIp(ip?: string | null): string | null {
    if (!ip) return null;
    if (ip.includes('.')) {
      const p = ip.split('.');
      return p.length === 4 ? `${p[0]}.${p[1]}.x.x` : 'x.x.x.x';
    }
    if (ip.includes(':')) {
      const p = ip.split(':');
      return `${p[0]}:${p[1] || ''}::masked`;
    }
    return 'masked';
  }
  private extractIp(req: any): string | null {
    // PRIORITÉ au X-Forwarded-For : derrière CloudFront+ALB, `req.ip` est l'IP privée
    // de l'ALB (10.20.x.x), PAS le visiteur. On prend l'entrée la plus à gauche (client
    // d'origine). Corrige le log ET le `remoteip` envoyé à Cloudflare. Fallback req.ip.
    const fwd = req?.headers?.['x-forwarded-for'];
    let xff: string | null = null;
    if (Array.isArray(fwd)) xff = fwd[0] || null;
    else if (typeof fwd === 'string') xff = fwd.split(',')[0].trim() || null;
    return xff || req?.ip || null;
  }

  /** INSERT best-effort dans security_events. Ne lève jamais. Token jamais stocké. */
  private async log(
    status: TurnstileStatus,
    route: TurnstileRoute,
    req: any,
    cfCodes: string[] = [],
  ): Promise<void> {
    try {
      const ip = this.extractIp(req);
      const routePath = req?.originalUrl || req?.url || `/auth/${route}`;
      const method = req?.method || 'POST';
      const decision =
        status === 'SUCCESS' ||
        status === 'FAIL_OPEN_ALLOWED' ||
        status === 'STALE_ALLOWED'
          ? 'ALLOW'
          : 'LOG_ONLY';
      // On stocke les error-codes Cloudflare (jamais de PII : ce sont des libellés
      // techniques type 'timeout-or-duplicate', 'invalid-input-response').
      const meta: Record<string, unknown> = { route, source: 'turnstile' };
      if (Array.isArray(cfCodes) && cfCodes.length) meta.cf_codes = cfCodes;
      await this.dataSource.query(
        `INSERT INTO mazadtn.security_events
           (route, method, risk_score, event_type, decision, ip_hash, ip_masked, user_agent_hash, metadata)
         VALUES ($1, $2, 0, $3, $4, $5, $6, $7, $8::jsonb)`,
        [
          routePath,
          method,
          `TURNSTILE_${status}`,
          decision,
          this.hash(ip),
          this.maskIp(ip),
          this.hash(req?.headers?.['user-agent']),
          JSON.stringify(meta),
        ],
      );
    } catch (e: any) {
      // Jamais bloquant : un échec de log n'impacte pas l'auth.
      this.logger.warn(`[Turnstile] security_event log non bloquant: ${e?.message}`);
    }
  }
}
