import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import * as crypto from 'crypto';
import { SupportService } from '../support/support.service';
import { EmailService } from '../email/email.service';
import {
  SupportCategory,
  SupportPriority,
  SupportType,
} from '../support/enums/support.enums';

export interface OpsErrorInput {
  httpStatus: number;
  method?: string | null;
  route?: string | null; // pattern Express (ex. /lots/:id)
  path?: string | null; // chemin réel sans query
  exceptionName?: string | null;
  message?: string | null;
  stack?: string | null;
}

export interface OpsErrorListFilters {
  status?: 'open' | 'acknowledged' | 'all';
  limit?: number;
}

/**
 * Gardien d'exploitation — persistance & corrélation des incidents backend.
 *
 * 100 % ADDITIF. INERTE tant que OPS_ERROR_WATCHER_ENABLED !== 'true' (record()
 * sort immédiatement). Tout est best-effort : une panne du gardien ne doit JAMAIS
 * perturber la requête d'origine ni le filtre d'exceptions (voir OpsErrorFilter).
 */
@Injectable()
export class OpsMonitoringService {
  private readonly logger = new Logger(OpsMonitoringService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly support: SupportService,
    private readonly email: EmailService,
  ) {}

  isEnabled(): boolean {
    return (process.env.OPS_ERROR_WATCHER_ENABLED || 'false').toLowerCase() === 'true';
  }

  /** Destinataire des alertes e-mail d'incident (configurable, défaut = propriétaire). */
  private alertRecipient(): string {
    return (process.env.OPS_ALERT_EMAIL || 'sqlcab@gmail.com').trim();
  }

  /** Normalise un message pour l'empreinte (retire ids/uuid/nombres volatils). */
  private normalizeForFingerprint(msg: string): string {
    return String(msg || '')
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':uuid')
      .replace(/\b\d+\b/g, ':n')
      .slice(0, 300)
      .trim();
  }

  private fingerprint(evt: OpsErrorInput): string {
    const basis = [
      evt.method || '',
      evt.route || evt.path || '',
      evt.exceptionName || '',
      this.normalizeForFingerprint(evt.message || ''),
    ].join('|');
    return crypto.createHash('sha1').update(basis).digest('hex');
  }

  private severityFor(status: number): string {
    if (status >= 500) return status >= 599 ? 'critical' : 'error';
    return 'warn';
  }

  private priorityFor(severity: string): SupportPriority {
    if (severity === 'critical') return SupportPriority.URGENT;
    if (severity === 'error') return SupportPriority.HIGH;
    return SupportPriority.NORMAL;
  }

  /**
   * Enregistre une erreur (best-effort). Upsert par empreinte. À la 1re occurrence
   * d'une empreinte, crée un ticket support système et le corrèle. Ne lève jamais.
   */
  async record(evt: OpsErrorInput): Promise<void> {
    if (!this.isEnabled()) return;
    try {
      const fp = this.fingerprint(evt);
      const severity = this.severityFor(evt.httpStatus);
      const message = (evt.message || '').slice(0, 2000);
      const stack = (evt.stack || '').slice(0, 4000);

      // Upsert : (xmax = 0) ⇒ ligne réellement INSÉRÉE par cet ordre (1re occurrence).
      const rows: Array<{
        id: string;
        occurrences: number;
        support_ticket_id: string | null;
        inserted: boolean;
      }> = await this.dataSource.query(
        `INSERT INTO mazadtn.ops_error_events
           (fingerprint, severity, http_status, method, route, path, exception_name, message, stack_sample)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (fingerprint) DO UPDATE SET
           occurrences  = mazadtn.ops_error_events.occurrences + 1,
           last_seen_at = NOW(),
           updated_at   = NOW(),
           http_status  = EXCLUDED.http_status,
           severity     = EXCLUDED.severity
         RETURNING id, occurrences, support_ticket_id, (xmax = 0) AS inserted`,
        [
          fp,
          severity,
          evt.httpStatus || null,
          (evt.method || '').slice(0, 10) || null,
          (evt.route || '').slice(0, 500) || null,
          (evt.path || '').slice(0, 500) || null,
          (evt.exceptionName || '').slice(0, 180) || null,
          message || null,
          stack || null,
        ],
      );

      const row = rows?.[0];
      if (!row) return;

      // 1re occurrence d'une empreinte sans ticket ⇒ ouvre un ticket système.
      if (row.inserted && !row.support_ticket_id) {
        await this.openTicketFor(row.id, {
          fingerprint: fp,
          severity,
          method: evt.method || '',
          route: evt.route || evt.path || '',
          exceptionName: evt.exceptionName || 'Error',
          message,
        });
      }
    } catch (e: any) {
      // Best-effort strict : on log en warn et on n'impacte rien.
      this.logger.warn(`[ops] record() échoué: ${e?.message}`);
    }
  }

  private async openTicketFor(
    eventId: string,
    info: {
      fingerprint: string;
      severity: string;
      method: string;
      route: string;
      exceptionName: string;
      message: string;
    },
  ): Promise<void> {
    try {
      const subject = `Incident backend : ${info.exceptionName} ${info.method} ${info.route}`.trim();
      const description = [
        `Un incident technique a été détecté automatiquement par le Gardien d'exploitation.`,
        ``,
        `• Sévérité : ${info.severity}`,
        `• Endpoint : ${info.method} ${info.route}`,
        `• Exception : ${info.exceptionName}`,
        `• Message : ${info.message || '(non fourni)'}`,
        `• Empreinte : ${info.fingerprint}`,
        ``,
        `Les occurrences suivantes de cette même erreur seront regroupées sur cet incident (pas de nouveau ticket).`,
      ].join('\n');

      const ticket = await this.support.createSystemTicket({
        subject,
        description,
        category: SupportCategory.TECHNICAL,
        type: SupportType.TECHNIQUE,
        priority: this.priorityFor(info.severity),
      });

      await this.dataSource.query(
        `UPDATE mazadtn.ops_error_events
           SET support_ticket_id = $2, support_ticket_number = $3, updated_at = NOW()
         WHERE id = $1`,
        [eventId, ticket.id, ticket.ticketNumber],
      );

      // Alerte e-mail (best-effort, uniquement à la 1re occurrence d'une empreinte).
      await this.sendAlertEmail(ticket.ticketNumber, info);
    } catch (e: any) {
      this.logger.warn(`[ops] création ticket système échouée: ${e?.message}`);
    }
  }

  /** E-mail d'alerte incident vers le propriétaire (best-effort, jamais bloquant). */
  private async sendAlertEmail(
    ticketNumber: string,
    info: {
      fingerprint: string;
      severity: string;
      method: string;
      route: string;
      exceptionName: string;
      message: string;
    },
  ): Promise<void> {
    try {
      const to = this.alertRecipient();
      const sevUpper = (info.severity || 'error').toUpperCase();
      const subject = `🚨 Incident backend MazadTN [${sevUpper}] — ${info.exceptionName} (${ticketNumber})`;
      const esc = (s: string) =>
        String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const html = `
        <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#0f172a">
          <div style="background:#b91c1c;color:#fff;padding:16px 20px;border-radius:12px 12px 0 0">
            <h2 style="margin:0;font-size:18px">🚨 Nouvel incident backend détecté</h2>
          </div>
          <div style="border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;padding:20px">
            <p style="margin:0 0 14px;color:#475569">
              Le Gardien d'exploitation a détecté une nouvelle erreur serveur en production.
              Un ticket de support a été ouvert automatiquement.
            </p>
            <table style="width:100%;border-collapse:collapse;font-size:14px">
              <tr><td style="padding:6px 0;color:#64748b;width:130px">Sévérité</td><td style="padding:6px 0;font-weight:bold">${esc(sevUpper)}</td></tr>
              <tr><td style="padding:6px 0;color:#64748b">Endpoint</td><td style="padding:6px 0;font-family:monospace">${esc(info.method)} ${esc(info.route)}</td></tr>
              <tr><td style="padding:6px 0;color:#64748b">Exception</td><td style="padding:6px 0;font-weight:bold">${esc(info.exceptionName)}</td></tr>
              <tr><td style="padding:6px 0;color:#64748b">Message</td><td style="padding:6px 0">${esc(info.message) || '(non fourni)'}</td></tr>
              <tr><td style="padding:6px 0;color:#64748b">Ticket</td><td style="padding:6px 0;font-weight:bold">${esc(ticketNumber)}</td></tr>
            </table>
            <div style="margin-top:18px">
              <a href="https://admin.mazadtn.com" style="display:inline-block;background:#0f172a;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:14px">
                Ouvrir le cockpit Exploitation
              </a>
            </div>
            <p style="margin:18px 0 0;color:#94a3b8;font-size:12px">
              Les répétitions de cette même erreur sont regroupées : vous ne recevrez pas d'e-mail
              supplémentaire pour cet incident précis.
            </p>
          </div>
        </div>`;
      // Compte principal (adresse expéditeur connue/éprouvée) — garantit la
      // délivrabilité ; le compte « alerts » peut avoir une adresse vide si non configuré.
      const res = await this.email.send({ to, subject, html });
      if (res?.success) {
        this.logger.log(`[ops] Alerte e-mail envoyée à ${to} (${ticketNumber}).`);
      } else {
        this.logger.warn(`[ops] Alerte e-mail non envoyée: ${res?.error || 'inconnu'}`);
      }
    } catch (e: any) {
      this.logger.warn(`[ops] envoi alerte e-mail échoué: ${e?.message}`);
    }
  }

  /** Liste pour le cockpit Exploitation (ADMIN). */
  async list(filters: OpsErrorListFilters = {}) {
    const limit = Math.min(Math.max(Number(filters.limit) || 100, 1), 500);
    const where =
      filters.status === 'acknowledged'
        ? 'WHERE acknowledged_at IS NOT NULL'
        : filters.status === 'all'
          ? ''
          : 'WHERE acknowledged_at IS NULL';
    const rows = await this.dataSource.query(
      `SELECT id, fingerprint, severity, http_status, method, route, path,
              exception_name, message, occurrences,
              first_seen_at, last_seen_at, acknowledged_at, acknowledged_by,
              support_ticket_id, support_ticket_number
         FROM mazadtn.ops_error_events
         ${where}
         ORDER BY last_seen_at DESC
         LIMIT ${limit}`,
    );
    return rows.map((r: any) => ({
      id: r.id,
      fingerprint: r.fingerprint,
      severity: r.severity,
      httpStatus: r.http_status,
      method: r.method,
      route: r.route,
      path: r.path,
      exceptionName: r.exception_name,
      message: r.message,
      occurrences: Number(r.occurrences),
      firstSeenAt: r.first_seen_at,
      lastSeenAt: r.last_seen_at,
      acknowledgedAt: r.acknowledged_at,
      acknowledgedBy: r.acknowledged_by,
      supportTicketId: r.support_ticket_id,
      supportTicketNumber: r.support_ticket_number,
    }));
  }

  /** Compteurs pour le widget « Alertes » du Centre Opérations. */
  async summary() {
    const rows = await this.dataSource.query(
      `SELECT
         COUNT(*) FILTER (WHERE acknowledged_at IS NULL)                          AS open,
         COUNT(*) FILTER (WHERE acknowledged_at IS NULL AND severity = 'critical') AS open_critical,
         COALESCE(SUM(occurrences) FILTER (WHERE acknowledged_at IS NULL), 0)      AS open_occurrences,
         MAX(last_seen_at)                                                         AS last_seen_at
       FROM mazadtn.ops_error_events`,
    );
    const r = rows?.[0] || {};
    return {
      open: Number(r.open || 0),
      openCritical: Number(r.open_critical || 0),
      openOccurrences: Number(r.open_occurrences || 0),
      lastSeenAt: r.last_seen_at || null,
      enabled: this.isEnabled(),
    };
  }

  /** Acquittement par un opérateur. */
  async acknowledge(id: string, by: string) {
    await this.dataSource.query(
      `UPDATE mazadtn.ops_error_events
         SET acknowledged_at = NOW(), acknowledged_by = $2, updated_at = NOW()
       WHERE id = $1 AND acknowledged_at IS NULL`,
      [id, (by || 'opérateur').slice(0, 200)],
    );
    return { ok: true };
  }
}
