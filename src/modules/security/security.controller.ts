/**
 * SecurityController
 *
 * Exposes REST endpoints for:
 *  - MFA lifecycle (setup, verify, disable, backup codes)
 *  - Token lifecycle (refresh via HttpOnly cookie, logout)
 *  - Admin audit log access
 *
 * H1 FIX: Refresh tokens are issued as HttpOnly cookies.
 *   - Cookie is NOT accessible to JavaScript (XSS-proof)
 *   - POST /auth/refresh reads the token from cookie (backward-compat: falls back to body)
 *   - POST /auth/logout clears the cookie
 */
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { Request, Response } from 'express';
import { MfaService } from './services/mfa.service';
import { AdminMfaEnrollmentService } from './services/admin-mfa-enrollment.service';
import { AntiCollusionService } from '../security-engine/anti-collusion/anti-collusion.service'; // SPRINT 8
import { TokenService } from './services/token.service';
import { SecurityAuditService } from './security-audit.service';
import type { AuditSeverity } from './security-audit.service';
import { Roles, UserRole } from './decorators/roles.decorator';
import { Public } from './decorators/public.decorator';
import { AuditAction } from './decorators/audit.decorator';
import { RolesGuard } from './guards/roles.guard';
import { IpWhitelistGuard } from './guards/ip-whitelist.guard';

// ---------------------------------------------------------------------------
// Cookie configuration
// ---------------------------------------------------------------------------
const REFRESH_TOKEN_COOKIE = 'refresh_token';
const REFRESH_TOKEN_COOKIE_OPTIONS = {
  httpOnly: true,                                         // H1: NOT accessible to JS
  secure: process.env.NODE_ENV === 'production',          // HTTPS only in prod
  sameSite: 'strict' as const,                           // CSRF mitigation
  path: '/api/security/auth',                             // Scoped to refresh/logout
  maxAge: 7 * 24 * 60 * 60 * 1000,                       // 7 days in ms
};

/**
 * Parse a refresh token from the cookie header (manual — no cookie-parser needed).
 */
function extractRefreshTokenFromCookie(req: Request): string | null {
  const cookieHeader = req.headers?.cookie || '';
  const match = cookieHeader.match(
    new RegExp(`(?:^|;\\s*)${REFRESH_TOKEN_COOKIE}=([^;]+)`),
  );
  return match ? decodeURIComponent(match[1]) : null;
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

@Controller('security')
export class SecurityController {
  constructor(
    private readonly mfaService: MfaService,
    private readonly tokenService: TokenService,
    private readonly auditService: SecurityAuditService,
    private readonly adminMfaEnrollment: AdminMfaEnrollmentService,
    private readonly antiCollusion: AntiCollusionService, // SPRINT 8
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /** SPRINT 5-A — true si le rôle courant est un rôle admin. */
  private isAdminRole(req: any): boolean {
    return ['admin', 'super_admin', 'superadmin', 'administrator'].includes(
      String(req?.user?.role || '').toLowerCase(),
    );
  }

  // ---------------------------------------------------------------------------
  // MFA endpoints (all require valid JWT — covered by global APP_GUARD)
  // ---------------------------------------------------------------------------

  @Post('mfa/setup')
  @AuditAction('MFA_SETUP')
  @HttpCode(HttpStatus.OK)
  async setupMfa(@Req() req: any) {
    const user = req.user;
    const result = await this.mfaService.generateSecret(user.sub, user.email);

    await this.auditService.logSecurityEvent({
      action: 'MFA_SETUP_INITIATED',
      userId: user.sub,
      ipAddress: this.resolveIp(req),
      severity: 'MEDIUM',
    });

    return {
      message: 'Scan the QR code with your authenticator app, then call /mfa/verify to activate.',
      secret: result.secret,
      qrCode: result.qrCode,
      backupCodes: result.backupCodes,
    };
  }

  @Post('mfa/verify')
  @AuditAction('MFA_VERIFY')
  @HttpCode(HttpStatus.OK)
  async verifyMfa(@Req() req: any, @Body() body: { token: string }) {
    const user = req.user;
    const success = await this.mfaService.enableMfa(user.sub, body.token);

    await this.auditService.logMfaAttempt(user.sub, success, this.resolveIp(req));

    if (!success) {
      return { success: false, message: 'Invalid TOTP token. MFA not enabled.' };
    }
    // SPRINT 5-A — événement monitor (LOG_ONLY) pour les rôles admin.
    if (this.isAdminRole(req)) {
      await this.adminMfaEnrollment.logAdminMfaEvent(
        'ADMIN_MFA_ENABLED', user.sub, String(user.role || ''), '/security/mfa/verify',
      );
    }
    return { success: true, message: 'MFA enabled successfully.' };
  }

  @Post('mfa/disable')
  @AuditAction('MFA_DISABLE')
  @HttpCode(HttpStatus.OK)
  async disableMfa(@Req() req: any, @Body() body: { token: string }) {
    const user = req.user;
    const isValid = await this.mfaService.verifyToken(user.sub, body.token);
    if (!isValid) {
      return { success: false, message: 'Invalid TOTP token. MFA not disabled.' };
    }

    await this.mfaService.disableMfa(user.sub);

    await this.auditService.logSecurityEvent({
      action: 'MFA_DISABLED',
      userId: user.sub,
      ipAddress: this.resolveIp(req),
      severity: 'MEDIUM',
    });
    // SPRINT 5-A — événement monitor (LOG_ONLY) pour les rôles admin.
    if (this.isAdminRole(req)) {
      await this.adminMfaEnrollment.logAdminMfaEvent(
        'ADMIN_MFA_DISABLED', user.sub, String(user.role || ''), '/security/mfa/disable',
      );
    }

    return { success: true, message: 'MFA disabled successfully.' };
  }

  @Post('mfa/backup-codes')
  @AuditAction('MFA_BACKUP_CODE_USED')
  @HttpCode(HttpStatus.OK)
  async useBackupCode(@Req() req: any, @Body() body: { code: string }) {
    const user = req.user;
    const success = await this.mfaService.useBackupCode(user.sub, body.code);

    await this.auditService.logSecurityEvent({
      action: 'MFA_BACKUP_CODE_USED',
      userId: user.sub,
      ipAddress: this.resolveIp(req),
      severity: success ? 'MEDIUM' : 'HIGH',
      details: { success },
    });

    if (!success) {
      return { success: false, message: 'Invalid or already used backup code.' };
    }
    return { success: true, message: 'Backup code accepted.' };
  }

  /**
   * SPRINT 4.6 — Régénère les codes de secours (exige le TOTP courant).
   * Révoque les anciens codes. Affichés UNE seule fois.
   */
  @Post('mfa/backup-codes/regenerate')
  @AuditAction('MFA_BACKUP_CODES_REGENERATE')
  @HttpCode(HttpStatus.OK)
  async regenerateBackupCodes(@Req() req: any, @Body() body: { token: string }) {
    const user = req.user;
    const isValid = await this.mfaService.verifyToken(user.sub, body?.token || '');
    if (!isValid) {
      return { success: false, message: 'Code TOTP invalide. Codes non régénérés.' };
    }
    const codes = await this.mfaService.regenerateBackupCodes(user.sub);
    await this.auditService.logSecurityEvent({
      action: 'MFA_BACKUP_CODES_REGENERATED',
      userId: user.sub,
      ipAddress: this.resolveIp(req),
      severity: 'MEDIUM',
    });
    return { success: true, backupCodes: codes };
  }

  /**
   * GET /security/mfa/status — SPRINT 5-A — statut MFA de l'utilisateur courant
   * (pour la bannière d'enrôlement). Lecture seule, non bloquant.
   */
  @Get('mfa/status')
  @HttpCode(HttpStatus.OK)
  async mfaStatus(@Req() req: any) {
    const enabled = await this.mfaService.isMfaEnabled(req.user?.sub);
    const remaining = enabled
      ? await this.mfaService.remainingBackupCodes(req.user?.sub)
      : 0;
    return { enabled, remainingBackupCodes: remaining, role: req.user?.role ?? null };
  }

  // ---------------------------------------------------------------------------
  // SPRINT 4.6 — Reset MFA (récupération de compte) — RBAC strict + audit
  // NON DESTRUCTIF : désactive la MFA (is_enabled=false) sans supprimer la ligne.
  // ---------------------------------------------------------------------------

  /**
   * POST /security/admin/mfa/reset — Reset MFA d'un compte (admin/super_admin).
   * Justification obligatoire. Audité (HIGH). IP-whitelist. Réversible (ré-enrôlement).
   */
  @Post('admin/mfa/reset')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @UseGuards(RolesGuard, IpWhitelistGuard)
  @AuditAction('MFA_ADMIN_RESET')
  @HttpCode(HttpStatus.OK)
  async adminResetMfa(
    @Req() req: any,
    @Body() body: { userId: string; reason: string },
  ) {
    const targetUserId = String(body?.userId || '').trim();
    const reason = String(body?.reason || '').trim();
    if (!targetUserId) throw new BadRequestException('userId requis.');
    if (reason.length < 10) {
      throw new BadRequestException('Justification obligatoire (≥ 10 caractères).');
    }
    const result = await this.mfaService.adminResetMfa(targetUserId);
    await this.auditService.logSecurityEvent({
      action: 'MFA_ADMIN_RESET',
      userId: req.user?.sub ?? null,
      ipAddress: this.resolveIp(req),
      severity: 'HIGH',
      details: { targetUserId, reason, existed: result.existed },
    });
    // TODO (S5) : notifier l'utilisateur par email (hook EmailService).
    return {
      success: true,
      reset: result.reset,
      message: result.existed
        ? 'MFA réinitialisée — l\'utilisateur devra ré-enrôler.'
        : 'Aucune MFA active pour cet utilisateur.',
    };
  }

  /**
   * POST /security/admin/mfa/reset-bailiff — Reset MFA d'un HUISSIER (super_admin only).
   * Plus strict : justification + (recommandé) validation superviseur. Audité (HIGH).
   */
  @Post('admin/mfa/reset-bailiff')
  @Roles(UserRole.SUPER_ADMIN)
  @UseGuards(RolesGuard, IpWhitelistGuard)
  @AuditAction('MFA_BAILIFF_RESET')
  @HttpCode(HttpStatus.OK)
  async resetBailiffMfa(
    @Req() req: any,
    @Body() body: { userId: string; reason: string; supervisorValidation?: string },
  ) {
    const targetUserId = String(body?.userId || '').trim();
    const reason = String(body?.reason || '').trim();
    if (!targetUserId) throw new BadRequestException('userId requis.');
    if (reason.length < 20) {
      throw new BadRequestException(
        'Justification renforcée obligatoire pour un huissier (≥ 20 caractères).',
      );
    }
    const result = await this.mfaService.adminResetMfa(targetUserId);
    await this.auditService.logSecurityEvent({
      action: 'MFA_BAILIFF_RESET',
      userId: req.user?.sub ?? null,
      ipAddress: this.resolveIp(req),
      severity: 'HIGH',
      details: {
        targetUserId,
        reason,
        supervisorValidation: body?.supervisorValidation || null,
        existed: result.existed,
      },
    });
    // TODO (S5B) : notification + traçabilité légale renforcée (signature/adjudication).
    return {
      success: true,
      reset: result.reset,
      message: 'MFA huissier réinitialisée — ré-enrôlement requis (action tracée).',
    };
  }

  /**
   * GET /security/admin/mfa/enrollment-status — Indicateurs d'enrôlement MFA
   * (admins/huissiers avec/sans MFA). Lecture seule, pour le mode monitor (S5).
   */
  @Get('admin/mfa/enrollment-status')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @UseGuards(RolesGuard, IpWhitelistGuard)
  @AuditAction('MFA_ENROLLMENT_STATUS_VIEW')
  async enrollmentStatus() {
    const rows: Array<{ role: string; total: string; with_mfa: string }> =
      await this.dataSource.query(
        `SELECT lower(u.role) AS role,
                COUNT(*) AS total,
                COUNT(*) FILTER (WHERE m.is_enabled = true) AS with_mfa
           FROM mazadtn.users u
           LEFT JOIN mazadtn.mfa_secrets m ON m.user_id = u.id
          WHERE lower(u.role) IN
                ('admin','super_admin','superadmin','administrator','bailiff','huissier','auctioneer')
          GROUP BY lower(u.role)`,
      );
    const ADMIN = new Set(['admin', 'super_admin', 'superadmin', 'administrator']);
    const acc = (pred: (r: string) => boolean) =>
      rows.filter((r) => pred(r.role)).reduce(
        (a, r) => {
          a.total += Number(r.total);
          a.withMfa += Number(r.with_mfa);
          return a;
        },
        { total: 0, withMfa: 0 },
      );
    const admins = acc((r) => ADMIN.has(r));
    const bailiffs = acc((r) => !ADMIN.has(r));
    return {
      admins: { ...admins, withoutMfa: admins.total - admins.withMfa },
      bailiffs: { ...bailiffs, withoutMfa: bailiffs.total - bailiffs.withMfa },
      monitorOnly: true,
    };
  }

  /**
   * GET /security/admin/mfa/metrics — SPRINT 5-A — Métriques d'adoption MFA admin
   * (total, activés, manquants, taux, activations récentes, par rôle). Lecture seule.
   */
  @Get('admin/mfa/metrics')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @UseGuards(RolesGuard, IpWhitelistGuard)
  @AuditAction('MFA_ADMIN_METRICS_VIEW')
  async adminMfaMetrics() {
    return this.adminMfaEnrollment.getMetrics(new Date().toISOString());
  }

  // ---------------------------------------------------------------------------
  // SPRINT 7.1 — Dashboard Sécurité (MVP, LECTURE SEULE). Agrégats + liste paginée.
  // Aucune mutation, aucun toggle, aucun enforcement. IP jamais en clair (ip_masked).
  // ---------------------------------------------------------------------------

  /**
   * GET /security/admin/overview — agrégats sécurité (24h / 7j), top-N, admins sans MFA.
   */
  @Get('admin/overview')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @UseGuards(RolesGuard, IpWhitelistGuard)
  @AuditAction('SECURITY_OVERVIEW_VIEW')
  async securityOverview() {
    const q = (sql: string) => this.dataSource.query(sql).catch(() => []);
    const num = (rows: any[], col = 'n') => Number(rows?.[0]?.[col] ?? 0);

    const [
      ev24, ev7, dec24, dec7, avg, topRoutes, topRoles, topCountries, topDecisions, topRules,
    ] = await Promise.all([
      q(`SELECT COUNT(*) n FROM mazadtn.security_events WHERE created_at > NOW()-INTERVAL '24 hours'`),
      q(`SELECT COUNT(*) n FROM mazadtn.security_events WHERE created_at > NOW()-INTERVAL '7 days'`),
      q(`SELECT COUNT(*) n FROM mazadtn.security_decisions WHERE created_at > NOW()-INTERVAL '24 hours'`),
      q(`SELECT COUNT(*) n FROM mazadtn.security_decisions WHERE created_at > NOW()-INTERVAL '7 days'`),
      q(`SELECT COALESCE(ROUND(AVG(risk_score)::numeric,1),0) n FROM mazadtn.security_events WHERE created_at > NOW()-INTERVAL '7 days'`),
      q(`SELECT route AS k, COUNT(*) n FROM mazadtn.security_events WHERE created_at > NOW()-INTERVAL '7 days' GROUP BY route ORDER BY n DESC LIMIT 10`),
      q(`SELECT COALESCE(lower(role),'(anonyme)') AS k, COUNT(*) n FROM mazadtn.security_events WHERE created_at > NOW()-INTERVAL '7 days' GROUP BY lower(role) ORDER BY n DESC LIMIT 10`),
      q(`SELECT COALESCE(country,'(n/a)') AS k, COUNT(*) n FROM mazadtn.security_events WHERE created_at > NOW()-INTERVAL '7 days' GROUP BY country ORDER BY n DESC LIMIT 10`),
      q(`SELECT decision AS k, COUNT(*) n FROM mazadtn.security_events WHERE created_at > NOW()-INTERVAL '7 days' GROUP BY decision ORDER BY n DESC LIMIT 10`),
      q(`SELECT r->>'code' AS k, COUNT(*) n
           FROM mazadtn.security_decisions d
           CROSS JOIN LATERAL jsonb_array_elements(COALESCE(d.triggered_rules->'rules','[]'::jsonb)) r
          WHERE d.created_at > NOW()-INTERVAL '7 days'
          GROUP BY r->>'code' ORDER BY n DESC LIMIT 10`),
    ]);

    let adminWithoutMfa = 0;
    try {
      adminWithoutMfa = (await this.adminMfaEnrollment.getMetrics()).missing;
    } catch {
      adminWithoutMfa = 0;
    }

    const toList = (rows: any[]) =>
      (rows || []).map((r) => ({ key: r.k, count: Number(r.n) }));

    return {
      events24h: num(ev24),
      events7d: num(ev7),
      decisions24h: num(dec24),
      decisions7d: num(dec7),
      avgRiskScore: num(avg),
      adminWithoutMfa,
      topRoutes: toList(topRoutes),
      topRoles: toList(topRoles),
      topCountries: toList(topCountries),
      topDecisions: toList(topDecisions),
      topRules: toList(topRules),
      monitorOnly: true,
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * GET /security/admin/events — liste paginée des événements sécurité (lecture seule).
   * IP/UA jamais en clair (seul ip_masked est renvoyé). Tri created_at desc.
   */
  @Get('admin/events')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @UseGuards(RolesGuard, IpWhitelistGuard)
  @AuditAction('SECURITY_EVENTS_VIEW')
  async securityEvents(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('role') role?: string,
    @Query('decision') decision?: string,
    @Query('eventType') eventType?: string,
  ) {
    const p = Math.max(1, parseInt(page || '1', 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit || '25', 10) || 25));
    const offset = (p - 1) * l;

    const params = [
      dateFrom || null,
      dateTo || null,
      role || null,
      decision || null,
      eventType || null,
    ];
    const where = `
      WHERE ($1::timestamptz IS NULL OR created_at >= $1::timestamptz)
        AND ($2::timestamptz IS NULL OR created_at <= $2::timestamptz)
        AND ($3::text IS NULL OR lower(role) = lower($3))
        AND ($4::text IS NULL OR decision = $4)
        AND ($5::text IS NULL OR event_type = $5)`;

    const rows = await this.dataSource
      .query(
        `SELECT id, created_at, event_type, role, route, method, risk_score, decision,
                country, ip_masked
           FROM mazadtn.security_events ${where}
          ORDER BY created_at DESC
          LIMIT ${l} OFFSET ${offset}`,
        params,
      )
      .catch(() => []);

    const totalRows = await this.dataSource
      .query(`SELECT COUNT(*) n FROM mazadtn.security_events ${where}`, params)
      .catch(() => [{ n: 0 }]);
    const total = Number(totalRows?.[0]?.n ?? 0);

    return {
      page: p,
      limit: l,
      total,
      totalPages: Math.ceil(total / l) || 0,
      items: rows,
      monitorOnly: true,
    };
  }

  // ---------------------------------------------------------------------------
  // SPRINT 7.2 — Security Control Center (LECTURE SEULE). Viewers + audit trail.
  // Aucune mutation, aucun toggle. Trace les consultations dans security_audit_actions.
  // ---------------------------------------------------------------------------

  /** Audit best-effort d'une consultation admin (jamais bloquant ; pas d'IP en clair). */
  private async logAdminView(action: string, req: any): Promise<void> {
    try {
      await this.dataSource.query(
        `INSERT INTO mazadtn.security_audit_actions
           (actor_user_id, actor_role, action, target_type, metadata)
         VALUES ($1, $2, $3, 'security_control_center', $4::jsonb)`,
        [
          req?.user?.sub || req?.user?.id || null,
          String(req?.user?.role || '') || null,
          action,
          JSON.stringify({ route: String(req?.originalUrl || req?.url || ''), readonly: true }),
        ],
      );
    } catch {
      /* best-effort */
    }
  }

  /** GET /security/admin/rules — règles de risk scoring (lecture seule, paginé). */
  @Get('admin/rules')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @UseGuards(RolesGuard, IpWhitelistGuard)
  @AuditAction('SECURITY_RULES_VIEW')
  async securityRules(@Req() req: any, @Query('page') page?: string, @Query('limit') limit?: string) {
    await this.logAdminView('RISK_RULES_VIEWED', req);
    const p = Math.max(1, parseInt(page || '1', 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit || '50', 10) || 50));
    const items = await this.dataSource
      .query(
        `SELECT code, label, category, score_value, enabled, severity, monitor_only, applies_to_routes
           FROM mazadtn.security_risk_rules
          ORDER BY category, code LIMIT ${l} OFFSET ${(p - 1) * l}`,
      )
      .catch(() => []);
    const total = Number(
      (await this.dataSource.query(`SELECT COUNT(*) n FROM mazadtn.security_risk_rules`).catch(() => [{ n: 0 }]))?.[0]?.n ?? 0,
    );
    return { page: p, limit: l, total, totalPages: Math.ceil(total / l) || 0, items, monitorOnly: true };
  }

  /** GET /security/admin/flags — feature flags sécurité (lecture seule, paginé). */
  @Get('admin/flags')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @UseGuards(RolesGuard, IpWhitelistGuard)
  @AuditAction('SECURITY_FLAGS_VIEW')
  async securityFlags(@Req() req: any, @Query('page') page?: string, @Query('limit') limit?: string) {
    await this.logAdminView('FLAG_VIEWED', req);
    const p = Math.max(1, parseInt(page || '1', 10) || 1);
    const l = Math.min(200, Math.max(1, parseInt(limit || '100', 10) || 100));
    const items = await this.dataSource
      .query(
        `SELECT key, enabled, description, updated_at
           FROM mazadtn.security_feature_flags
          ORDER BY key LIMIT ${l} OFFSET ${(p - 1) * l}`,
      )
      .catch(() => []);
    const total = Number(
      (await this.dataSource.query(`SELECT COUNT(*) n FROM mazadtn.security_feature_flags`).catch(() => [{ n: 0 }]))?.[0]?.n ?? 0,
    );
    return { page: p, limit: l, total, totalPages: Math.ceil(total / l) || 0, items, monitorOnly: true };
  }

  /** GET /security/admin/decisions — décisions agrégées (24h/7j) + liste paginée. */
  @Get('admin/decisions')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @UseGuards(RolesGuard, IpWhitelistGuard)
  @AuditAction('SECURITY_DECISIONS_VIEW')
  async securityDecisions(@Req() req: any, @Query('page') page?: string, @Query('limit') limit?: string, @Query('decision') decision?: string) {
    await this.logAdminView('DECISIONS_VIEWED', req);
    const DECISIONS = ['ALLOW', 'LOG_ONLY', 'TURNSTILE', 'MFA_STEP_UP', 'REVIEW_REQUIRED', 'TEMP_BLOCK_REVIEW'];
    // FIX 2026-07-06 : les décisions du moteur sont journalisées dans `security_events`
    // (colonne `decision`), PAS dans `security_decisions` — table créée par le DDL mais
    // JAMAIS alimentée (aucun INSERT) → la page affichait 0 partout. On lit donc
    // security_events, en ne gardant que les lignes portant une vraie décision (exclut
    // les 253 logs d'accès legacy à `decision` NULL).
    const DECISION_FILTER = `decision IS NOT NULL AND decision <> ''`;
    const aggRows: Array<{ decision: string; c24: string; c7: string }> = await this.dataSource
      .query(
        `SELECT decision,
                COUNT(*) FILTER (WHERE created_at > NOW()-INTERVAL '24 hours') c24,
                COUNT(*) FILTER (WHERE created_at > NOW()-INTERVAL '7 days') c7
           FROM mazadtn.security_events
          WHERE ${DECISION_FILTER}
          GROUP BY decision`,
      )
      .catch(() => []);
    const byDec = Object.fromEntries(aggRows.map((r) => [r.decision, r]));
    const aggregates = DECISIONS.map((d) => ({
      decision: d,
      count24h: Number(byDec[d]?.c24 ?? 0),
      count7d: Number(byDec[d]?.c7 ?? 0),
    }));

    const p = Math.max(1, parseInt(page || '1', 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit || '25', 10) || 25));
    // Drill-down : filtre optionnel par décision (au clic sur une tuile). Validé contre
    // la liste blanche DECISIONS + paramétré ($1) → aucune injection possible.
    const wantDecision = DECISIONS.includes(String(decision || '').toUpperCase().trim())
      ? String(decision).toUpperCase().trim()
      : null;
    const itemFilter = wantDecision ? `${DECISION_FILTER} AND decision = $1` : DECISION_FILTER;
    const itemParams = wantDecision ? [wantDecision] : [];
    const items = await this.dataSource
      .query(
        `SELECT id, created_at, decision, risk_score, route, method,
                event_type AS reason, false AS enforcement_enabled, true AS monitor_only
           FROM mazadtn.security_events
          WHERE ${itemFilter}
          ORDER BY created_at DESC LIMIT ${l} OFFSET ${(p - 1) * l}`,
        itemParams,
      )
      .catch(() => []);
    const total = Number(
      (await this.dataSource
        .query(`SELECT COUNT(*) n FROM mazadtn.security_events WHERE ${itemFilter}`, itemParams)
        .catch(() => [{ n: 0 }]))?.[0]?.n ?? 0,
    );
    return { aggregates, page: p, limit: l, total, totalPages: Math.ceil(total / l) || 0, items, monitorOnly: true };
  }

  /** GET /security/admin/turnstile/metrics — métriques Turnstile (7j, lecture seule). */
  @Get('admin/turnstile/metrics')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @UseGuards(RolesGuard, IpWhitelistGuard)
  @AuditAction('SECURITY_TURNSTILE_METRICS_VIEW')
  async turnstileMetrics(@Req() req: any) {
    await this.logAdminView('TURNSTILE_METRICS_VIEWED', req);
    const rows: Array<{ event_type: string; n: string }> = await this.dataSource
      .query(
        `SELECT event_type, COUNT(*) n FROM mazadtn.security_events
          WHERE event_type LIKE 'TURNSTILE_%' AND created_at > NOW()-INTERVAL '7 days'
          GROUP BY event_type`,
      )
      .catch(() => []);
    const c = (suffix: string) => Number(rows.find((r) => r.event_type === `TURNSTILE_${suffix}`)?.n ?? 0);
    const success = c('SUCCESS');
    const failed = c('FAILED');
    const required = c('REQUIRED');
    const apiError = c('API_ERROR');
    const failOpen = c('FAIL_OPEN_ALLOWED');
    // Token présenté mais périmé/réutilisé (Cloudflare 'timeout-or-duplicate') laissé
    // passer en fail-open = humain lent / qui réessaie, PAS un bot. Introduit 2026-07-10.
    const staleAllowed = c('STALE_ALLOWED');
    const skipped = c('SKIPPED_DISABLED');
    const configError = c('CONFIG_ERROR');
    // Challenges réellement présentés (un token a été soumis) : succès + échec + périmé
    // + required (strict, token absent). Le fail-open pur (aucun token) est exclu.
    const challenges = success + failed + required + staleAllowed;
    const byRoute = await this.dataSource
      .query(
        `SELECT route AS k, COUNT(*) n FROM mazadtn.security_events
          WHERE event_type LIKE 'TURNSTILE_%' AND created_at > NOW()-INTERVAL '7 days'
          GROUP BY route ORDER BY n DESC LIMIT 10`,
      )
      .catch(() => []);
    // Détail des motifs d'échec (metadata.cf_codes) — permet de distinguer les vrais
    // bots (invalid-input-response) des humains (timeout-or-duplicate, désormais rare
    // car traité en STALE_ALLOWED). LEFT JOIN LATERAL → les échecs sans code (loggés
    // avant le suivi des motifs) apparaissent en '(non enregistré)'. Total = failed.
    const failedReasons = await this.dataSource
      .query(
        `SELECT COALESCE(code, '(non enregistré)') AS k, COUNT(*) n
           FROM mazadtn.security_events e
           LEFT JOIN LATERAL jsonb_array_elements_text(e.metadata->'cf_codes') code ON true
          WHERE e.event_type='TURNSTILE_FAILED' AND e.created_at > NOW()-INTERVAL '7 days'
          GROUP BY code ORDER BY n DESC LIMIT 15`,
      )
      .catch(() => []);
    // Classification ÉVÉNEMENT-PAR-ÉVÉNEMENT des échecs (pas de double comptage même si un
    // événement porte plusieurs cf_codes). Sépare : bots (token invalide/expiré = attendu),
    // frictions humaines (timeout-or-duplicate = réutilisation, désormais rare), et échecs
    // historiques loggés AVANT le suivi des motifs (2026-07-10) → non catégorisables.
    const cls: any =
      (await this.dataSource
        .query(
          `SELECT
             COUNT(*) FILTER (WHERE metadata ? 'cf_codes' AND metadata->'cf_codes' @> '["invalid-input-response"]')::int AS bots,
             COUNT(*) FILTER (WHERE metadata ? 'cf_codes' AND metadata->'cf_codes' @> '["timeout-or-duplicate"]')::int AS human_stale_failed,
             COUNT(*) FILTER (WHERE NOT (metadata ? 'cf_codes'))::int AS historical
           FROM mazadtn.security_events
          WHERE event_type='TURNSTILE_FAILED' AND created_at > NOW()-INTERVAL '7 days'`,
        )
        .catch(() => [{}]))?.[0] || {};
    const botsBlocked = Number(cls.bots ?? 0);
    const humanStaleFailed = Number(cls.human_stale_failed ?? 0);
    const historicalUnknown = Number(cls.historical ?? 0);
    // Vue centrée HUMAIN : ce qui compte réellement pour l'expérience d'inscription.
    // Passés = succès + fail-open (widget bloqué) + périmés laissés passer.
    // Bloqués = required (strict, token absent — 0 en fail-open) + échecs timeout humains.
    // Les bots (invalid-input-response) et l'historique NE comptent PAS comme des humains bloqués.
    const humanPassed = success + failOpen + staleAllowed;
    const humanBlocked = required + humanStaleFailed;
    const humanSuccessRate =
      humanPassed + humanBlocked > 0
        ? Math.round((humanPassed / (humanPassed + humanBlocked)) * 1000) / 1000
        : null;
    return {
      requested: challenges,
      success,
      failed,
      apiError,
      failOpenAllowed: failOpen,
      staleAllowed,
      skippedDisabled: skipped,
      configError,
      successRate: success + failed > 0 ? Math.round((success / (success + failed)) * 1000) / 1000 : null,
      // ── Vue centrée HUMAIN (2026-07-11) : la vraie mesure de la friction d'inscription ──
      humanPassed,
      humanBlocked,
      humanSuccessRate,
      botsBlocked,
      historicalUnknown,
      byRoute: (byRoute || []).map((r: any) => ({ key: r.k, count: Number(r.n) })),
      failedReasons: (failedReasons || []).map((r: any) => ({ key: r.k, count: Number(r.n) })),
      monitorOnly: true,
    };
  }

  // ---------------------------------------------------------------------------
  // SPRINT 7.3 — Dashboards sécurité Huissier & Superviseur + Investigation.
  // LECTURE SEULE. RolesGuard (PAS IpWhitelist : routes non-admin). 0 mutation.
  // Réutilise fraud_alerts (pas d'email/IP/UA exposés — UUID + titres uniquement).
  // ---------------------------------------------------------------------------

  /** GET /security/bailiff/overview — périmètre du huissier (ses ventes). Lecture seule. */
  @Get('bailiff/overview')
  @Roles(UserRole.BAILIFF)
  @UseGuards(RolesGuard)
  @AuditAction('BAILIFF_SECURITY_VIEW')
  async bailiffSecurityOverview(@Req() req: any) {
    await this.logAdminView('BAILIFF_SECURITY_VIEWED', req);
    const bailiffId = req?.user?.sub || req?.user?.id || null;
    const q = (sql: string, params: any[] = []) => this.dataSource.query(sql, params).catch(() => []);
    const n = (rows: any[]) => Number(rows?.[0]?.n ?? 0);
    // Périmètre : alertes liées aux ventes assignées à ce huissier (fraud_alerts.sale_id → sales.assigned_bailiff_id).
    const scope = `FROM mazadtn.fraud_alerts fa
                   JOIN mazadtn.sales s ON s.id = fa.sale_id
                   WHERE s.assigned_bailiff_id = $1`;
    const [fa, ss, sb, su, rr, recent] = await Promise.all([
      q(`SELECT COUNT(*) n ${scope} AND lower(fa.status) NOT IN ('closed','false_positive')`, [bailiffId]),
      q(`SELECT COUNT(DISTINCT fa.sale_id) n ${scope} AND lower(fa.status) NOT IN ('closed','false_positive')`, [bailiffId]),
      q(`SELECT COUNT(*) n ${scope} AND fa.bid_id IS NOT NULL AND lower(fa.status) NOT IN ('closed','false_positive')`, [bailiffId]),
      q(`SELECT COUNT(DISTINCT fa.user_id) n ${scope} AND fa.user_id IS NOT NULL AND lower(fa.status) NOT IN ('closed','false_positive')`, [bailiffId]),
      q(`SELECT COUNT(*) n ${scope} AND (lower(fa.severity)='high' OR lower(fa.status)='in_review')`, [bailiffId]),
      q(`SELECT fa.id, fa.alert_type, fa.severity, fa.status, fa.sale_id, fa.lot_id, fa.title, fa.created_at
           ${scope} ORDER BY fa.created_at DESC LIMIT 10`, [bailiffId]),
    ]);
    return {
      suspiciousSales: n(ss),
      suspiciousBids: n(sb),
      suspiciousUsers: n(su),
      fraudAlerts: n(fa),
      reviewRequired: n(rr),
      recentEvents: recent || [],
      perimeter: 'assigned_sales',
      monitorOnly: true,
      generatedAt: new Date().toISOString(),
    };
  }

  /** GET /security/supervisor/overview — vue plateforme superviseur. Lecture seule. */
  @Get('supervisor/overview')
  @Roles(UserRole.SUPERVISOR)
  @UseGuards(RolesGuard)
  @AuditAction('SUPERVISOR_SECURITY_VIEW')
  async supervisorSecurityOverview(@Req() req: any) {
    await this.logAdminView('SUPERVISOR_SECURITY_VIEWED', req);
    const q = (sql: string) => this.dataSource.query(sql).catch(() => []);
    const n = (rows: any[]) => Number(rows?.[0]?.n ?? 0);
    const [risk, crit, susp, fa, pending, ev24, ev7, topUsers, topSales] = await Promise.all([
      q(`SELECT COALESCE(ROUND(AVG(risk_score)::numeric,1),0) n FROM mazadtn.security_events WHERE created_at > NOW()-INTERVAL '7 days'`),
      q(`SELECT COUNT(*) n FROM mazadtn.security_events WHERE created_at > NOW()-INTERVAL '7 days' AND risk_score >= 70`),
      q(`SELECT COUNT(*) n FROM mazadtn.cancellation_requests WHERE status IN ('REQUESTED','BAILIFF_PENDING','CANCELLATION_PENDING','LEGAL_DISPUTE_REQUIRED')`),
      q(`SELECT COUNT(*) n FROM mazadtn.fraud_alerts WHERE lower(status) NOT IN ('closed','false_positive')`),
      q(`SELECT COUNT(*) n FROM mazadtn.fraud_alerts WHERE lower(status) IN ('open','in_review')`),
      q(`SELECT COUNT(*) n FROM mazadtn.security_events WHERE created_at > NOW()-INTERVAL '24 hours'`),
      q(`SELECT COUNT(*) n FROM mazadtn.security_events WHERE created_at > NOW()-INTERVAL '7 days'`),
      q(`SELECT user_id AS k, COUNT(*) n FROM mazadtn.fraud_alerts WHERE user_id IS NOT NULL AND lower(status) NOT IN ('closed','false_positive') GROUP BY user_id ORDER BY n DESC LIMIT 10`),
      q(`SELECT sale_id AS k, COUNT(*) n FROM mazadtn.fraud_alerts WHERE sale_id IS NOT NULL AND lower(status) NOT IN ('closed','false_positive') GROUP BY sale_id ORDER BY n DESC LIMIT 10`),
    ]);
    const toList = (rows: any[]) => (rows || []).map((r) => ({ key: r.k, count: Number(r.n) }));
    return {
      platformRiskScore: n(risk),
      criticalEvents: n(crit),
      suspendedSales: n(susp),
      fraudAlerts: n(fa),
      pendingInvestigations: n(pending),
      trends: { events24h: n(ev24), events7d: n(ev7) },
      topRiskUsers: toList(topUsers),
      topRiskSales: toList(topSales),
      monitorOnly: true,
      generatedAt: new Date().toISOString(),
    };
  }

  /** GET /security/investigation — alertes/événements regroupés (lecture seule, paginé). */
  @Get('investigation')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @UseGuards(RolesGuard)
  @AuditAction('SECURITY_INVESTIGATION_VIEW')
  async securityInvestigation(
    @Req() req: any,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('saleId') saleId?: string,
    @Query('userId') userId?: string,
    @Query('severity') severity?: string,
  ) {
    await this.logAdminView('INVESTIGATION_VIEWED', req);
    const role = String(req?.user?.role || '').toLowerCase();
    const isBailiff = ['bailiff', 'huissier', 'auctioneer'].includes(role);
    const bailiffId = req?.user?.sub || req?.user?.id || null;

    const p = Math.max(1, parseInt(page || '1', 10) || 1);
    const l = Math.min(100, Math.max(1, parseInt(limit || '25', 10) || 25));

    // Périmètre huissier : uniquement ses ventes assignées.
    const params: any[] = [dateFrom || null, dateTo || null, saleId || null, userId || null, severity || null];
    let scopeJoin = '';
    let scopeWhere = '';
    if (isBailiff) {
      scopeJoin = `JOIN mazadtn.sales s ON s.id = fa.sale_id`;
      scopeWhere = `AND s.assigned_bailiff_id = $6`;
      params.push(bailiffId);
    }
    const where = `
      WHERE ($1::timestamptz IS NULL OR fa.created_at >= $1::timestamptz)
        AND ($2::timestamptz IS NULL OR fa.created_at <= $2::timestamptz)
        AND ($3::uuid IS NULL OR fa.sale_id = $3::uuid)
        AND ($4::uuid IS NULL OR fa.user_id = $4::uuid)
        AND ($5::text IS NULL OR lower(fa.severity) = lower($5))
        ${scopeWhere}`;

    const items = await this.dataSource
      .query(
        `SELECT fa.id, fa.created_at, fa.alert_type, fa.severity, fa.status,
                fa.sale_id, fa.lot_id, fa.user_id, fa.bid_id, fa.title
           FROM mazadtn.fraud_alerts fa ${scopeJoin} ${where}
          ORDER BY fa.created_at DESC LIMIT ${l} OFFSET ${(p - 1) * l}`,
        params,
      )
      .catch(() => []);
    const totalRows = await this.dataSource
      .query(`SELECT COUNT(*) n FROM mazadtn.fraud_alerts fa ${scopeJoin} ${where}`, params)
      .catch(() => [{ n: 0 }]);
    const total = Number(totalRows?.[0]?.n ?? 0);

    return {
      page: p,
      limit: l,
      total,
      totalPages: Math.ceil(total / l) || 0,
      items,
      scope: isBailiff ? 'assigned_sales' : 'platform',
      monitorOnly: true,
    };
  }

  // ---------------------------------------------------------------------------
  // SPRINT 8 — Anti-Collusion V1 (MONITOR ONLY). Scan asynchrone + résumé.
  // Gated `security.collusion.enabled` (OFF par défaut → inerte). 0 blocage.
  // ---------------------------------------------------------------------------

  /** POST /security/admin/collusion/scan — déclenche un scan anti-collusion (monitor). */
  @Post('admin/collusion/scan')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @UseGuards(RolesGuard, IpWhitelistGuard)
  @AuditAction('COLLUSION_SCAN')
  @HttpCode(HttpStatus.OK)
  async collusionScan(@Req() req: any) {
    await this.logAdminView('COLLUSION_REVIEW_VIEWED', req);
    return this.antiCollusion.runScan('manual');
  }

  /** GET /security/admin/collusion/summary — top alertes collusion (lecture seule). */
  @Get('admin/collusion/summary')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @UseGuards(RolesGuard, IpWhitelistGuard)
  @AuditAction('COLLUSION_SUMMARY_VIEW')
  async collusionSummary(@Req() req: any) {
    await this.logAdminView('COLLUSION_REVIEW_VIEWED', req);
    return this.antiCollusion.summary();
  }

  // ---------------------------------------------------------------------------
  // Token endpoints
  // ---------------------------------------------------------------------------

  /**
   * POST /api/security/auth/refresh
   *
   * H1 FIX: Reads the refresh token from the HttpOnly cookie.
   * Backward compat: also accepts body.refreshToken during migration period.
   * Sets a new HttpOnly cookie with the rotated refresh token.
   * Returns ONLY { accessToken } — refresh token is NEVER in the JSON body.
   */
  @Public()
  @Post('auth/refresh')
  @AuditAction('TOKEN_REFRESH')
  @HttpCode(HttpStatus.OK)
  async refreshToken(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: { refreshToken?: string },
  ) {
    const ip = this.resolveIp(req);

    // Priority: HttpOnly cookie → body (migration fallback)
    const plainRefreshToken =
      extractRefreshTokenFromCookie(req) || body?.refreshToken || '';

    if (!plainRefreshToken) {
      return { success: false, message: 'No refresh token provided' };
    }

    const { accessToken, refreshToken: newRefreshToken } =
      await this.tokenService.refreshAccessToken(plainRefreshToken, ip);

    // Set the new refresh token as an HttpOnly cookie
    res.cookie(REFRESH_TOKEN_COOKIE, newRefreshToken, REFRESH_TOKEN_COOKIE_OPTIONS);

    await this.auditService.logSecurityEvent({
      action: 'TOKEN_REFRESH',
      ipAddress: ip,
      severity: 'LOW',
    });

    // Return ONLY the access token — refresh token stays in the cookie
    return { accessToken };
  }

  /**
   * POST /api/security/auth/logout
   *
   * Revokes the refresh token and clears the HttpOnly cookie.
   */
  @Post('auth/logout')
  @AuditAction('USER_LOGOUT')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() req: any,
    @Res({ passthrough: true }) res: Response,
    @Body() body: { refreshToken?: string },
  ) {
    const user = req.user;

    // Priority: cookie → body
    const plainRefreshToken =
      extractRefreshTokenFromCookie(req) || body?.refreshToken || '';

    if (plainRefreshToken) {
      await this.tokenService.revokeRefreshToken(plainRefreshToken);
    }

    // Clear the HttpOnly cookie regardless
    res.clearCookie(REFRESH_TOKEN_COOKIE, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/api/security/auth',
    });

    await this.auditService.logSecurityEvent({
      action: 'USER_LOGOUT',
      userId: user?.sub ?? null,
      ipAddress: this.resolveIp(req),
      severity: 'LOW',
    });

    return { success: true, message: 'Logged out successfully.' };
  }

  // ---------------------------------------------------------------------------
  // Admin endpoints
  // ---------------------------------------------------------------------------

  @Get('admin/audit-logs')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @UseGuards(RolesGuard, IpWhitelistGuard)
  @AuditAction('ADMIN_AUDIT_LOG_VIEW')
  async getAuditLogs(
    @Req() req: any,
    @Query('severity') severity?: AuditSeverity,
    @Query('action') action?: string,
    @Query('userId') userId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    await this.auditService.logAdminAccess(
      req.user?.sub,
      'security_audit_logs',
      this.resolveIp(req),
    );

    return this.auditService.getAuditLogs({
      severity,
      action,
      userId,
      limit: limit ? parseInt(limit, 10) : 50,
      offset: offset ? parseInt(offset, 10) : 0,
    });
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private resolveIp(req: any): string {
    const xff = req.headers?.['x-forwarded-for'];
    if (xff) {
      const first = (Array.isArray(xff) ? xff[0] : xff).split(',')[0].trim();
      if (first) return first;
    }
    return (req.ip || '').replace(/^::ffff:/, '') || 'unknown';
  }
}
