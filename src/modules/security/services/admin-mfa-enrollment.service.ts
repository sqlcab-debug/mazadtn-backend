import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * SPRINT 5-A — Indicateurs d'enrôlement MFA Admin (MONITOR ONLY).
 *
 * Calcule l'adoption MFA des comptes à privilèges et émet des événements
 * `security_events` en décision LOG_ONLY (jamais bloquant, jamais MFA_STEP_UP/
 * TEMP_BLOCK). Aucun guard, aucune régression. Lecture seule + best-effort.
 */
const ADMIN_ROLES_SQL = `'admin','super_admin','superadmin','administrator'`;

export type AdminMfaEventType =
  | 'ADMIN_WITHOUT_MFA'
  | 'ADMIN_MFA_ENABLED'
  | 'ADMIN_MFA_DISABLED';

export interface AdminMfaMetrics {
  total: number;
  withMfa: number;
  missing: number;
  adoptionRate: number; // 0..1
  recentlyEnabled: number; // MFA activée < 7 j (mfa_secrets.updated_at)
  byRole: Array<{ role: string; total: number; withMfa: number; missing: number }>;
  generatedAt: string;
  monitorOnly: true;
}

@Injectable()
export class AdminMfaEnrollmentService {
  private readonly logger = new Logger(AdminMfaEnrollmentService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /** Métriques d'adoption MFA des admins (lecture seule, fail-open). */
  async getMetrics(nowIso?: string): Promise<AdminMfaMetrics> {
    const empty: AdminMfaMetrics = {
      total: 0,
      withMfa: 0,
      missing: 0,
      adoptionRate: 0,
      recentlyEnabled: 0,
      byRole: [],
      generatedAt: nowIso || '',
      monitorOnly: true,
    };
    try {
      const rows: Array<{ role: string; total: string; with_mfa: string; recent: string }> =
        await this.dataSource.query(
          `SELECT lower(u.role) AS role,
                  COUNT(*) AS total,
                  COUNT(*) FILTER (WHERE m.is_enabled = true) AS with_mfa,
                  COUNT(*) FILTER (WHERE m.is_enabled = true AND m.updated_at > NOW() - INTERVAL '7 days') AS recent
             FROM mazadtn.users u
             LEFT JOIN mazadtn.mfa_secrets m ON m.user_id = u.id
            WHERE lower(u.role) IN (${ADMIN_ROLES_SQL})
            GROUP BY lower(u.role)`,
        );
      const byRole = rows.map((r) => {
        const total = Number(r.total);
        const withMfa = Number(r.with_mfa);
        return { role: r.role, total, withMfa, missing: total - withMfa };
      });
      const total = byRole.reduce((a, r) => a + r.total, 0);
      const withMfa = byRole.reduce((a, r) => a + r.withMfa, 0);
      const recentlyEnabled = rows.reduce((a, r) => a + Number(r.recent), 0);
      return {
        total,
        withMfa,
        missing: total - withMfa,
        adoptionRate: total > 0 ? Math.round((withMfa / total) * 1000) / 1000 : 0,
        recentlyEnabled,
        byRole,
        generatedAt: nowIso || '',
        monitorOnly: true,
      };
    } catch (e: any) {
      this.logger.warn(`getMetrics fallback (vide): ${e?.message}`);
      return empty;
    }
  }

  /**
   * Émet un événement MFA admin dans security_events (LOG_ONLY, best-effort).
   * ADMIN_WITHOUT_MFA → risk_score 80 (jamais bloquant en V1).
   */
  async logAdminMfaEvent(
    eventType: AdminMfaEventType,
    userId: string | null,
    role: string | null,
    route = '/auth/login',
  ): Promise<void> {
    try {
      const riskScore = eventType === 'ADMIN_WITHOUT_MFA' ? 80 : 0;
      await this.dataSource.query(
        `INSERT INTO mazadtn.security_events
           (user_id, role, route, method, risk_score, event_type, decision, metadata)
         VALUES ($1, $2, $3, 'POST', $4, $5, 'LOG_ONLY', $6::jsonb)`,
        [
          userId,
          role,
          route,
          riskScore,
          eventType,
          JSON.stringify({ source: 'admin-mfa-enrollment', monitorOnly: true }),
        ],
      );
    } catch (e: any) {
      this.logger.warn(`logAdminMfaEvent non bloquant: ${e?.message}`);
    }
  }
}
