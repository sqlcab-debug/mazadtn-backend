import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import * as crypto from 'crypto';
import { EmailService } from '../email/email.service';

/**
 * Relance d'ACTIVATION des comptes non activés (status='pending_email').
 *
 * Envoie l'e-mail « Activez votre compte » (lien /reset-password) aux prospects
 * qui n'ont jamais défini leur mot de passe. Récurrent : CHAQUE SAMEDI 18:00
 * (Afrique/Tunis). Garde-fous anti-spam :
 *  - cible : status='pending_email' + e-mail présent + e-mail non vérifié ;
 *  - plafond : 3 relances MAX par prospect (activation_relance_count) ;
 *  - fréquence : jamais deux relances à moins de 5 jours d'intervalle ;
 *  - token d'activation régénéré (7 j) à chaque envoi ;
 *  - kill-switch : ACTIVATION_RELANCE_ENABLED='false' désactive tout ;
 *  - l'envoi réel reste gaté par EMAIL_SEND_ENABLED (EmailService).
 */
@Injectable()
export class ActivationReminderService {
  private readonly logger = new Logger(ActivationReminderService.name);
  private readonly MAX_RELANCES = 3;
  private readonly MIN_DAYS_BETWEEN = 5;
  private readonly BATCH_LIMIT = 500;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly email: EmailService,
  ) {}

  isEnabled(): boolean {
    return String(process.env.ACTIVATION_RELANCE_ENABLED || 'true').trim().toLowerCase() !== 'false';
  }

  /** Samedi 18:00 (Afrique/Tunis) — relance hebdomadaire automatique. */
  @Cron('0 18 * * 6', { timeZone: 'Africa/Tunis' })
  async weeklyReminder(): Promise<void> {
    if (!this.isEnabled()) {
      this.logger.log('[ActivationRelance] désactivé (ACTIVATION_RELANCE_ENABLED=false) — cron ignoré.');
      return;
    }
    const res = await this.run({ dryRun: false }).catch((e) => {
      this.logger.error(`[ActivationRelance] cron échoué: ${e?.message}`);
      return null;
    });
    if (res) {
      this.logger.log(
        `[ActivationRelance][cron] éligibles=${res.eligible} envoyés=${res.sent} échecs=${res.failed}`,
      );
    }
  }

  /**
   * Exécute la relance. dryRun=true → compte seulement (aucun e-mail, aucune écriture).
   */
  async run(opts: { dryRun?: boolean } = {}): Promise<{
    dryRun: boolean;
    eligible: number;
    sent: number;
    failed: number;
  }> {
    const dryRun = opts.dryRun === true;
    if (!this.isEnabled()) {
      return { dryRun, eligible: 0, sent: 0, failed: 0 };
    }

    const rows = await this.dataSource.query(
      `SELECT id, email, first_name, last_name
         FROM mazadtn.users
        WHERE status = 'pending_email'
          AND email IS NOT NULL AND email <> ''
          AND COALESCE(is_email_verified, false) = false
          AND COALESCE(activation_relance_count, 0) < $1
          AND (activation_last_relance_at IS NULL
               OR activation_last_relance_at < NOW() - make_interval(days => $2))
        ORDER BY created_at ASC
        LIMIT $3`,
      [this.MAX_RELANCES, this.MIN_DAYS_BETWEEN, this.BATCH_LIMIT],
    );

    const eligible = rows.length;
    if (dryRun) {
      this.logger.log(`[ActivationRelance] dry-run — éligibles=${eligible}`);
      return { dryRun: true, eligible, sent: 0, failed: 0 };
    }

    let sent = 0;
    let failed = 0;
    for (const u of rows) {
      const name =
        [u.first_name, u.last_name].filter(Boolean).join(' ').trim() ||
        u.email;
      const token = crypto.randomBytes(32).toString('hex');
      const expires = new Date(Date.now() + 7 * 24 * 3600 * 1000);
      try {
        // Régénère le token AVANT l'envoi (lien valide 7 j).
        await this.dataSource.query(
          `UPDATE mazadtn.users SET password_reset_token = $2, password_reset_expires = $3 WHERE id = $1`,
          [u.id, token, expires],
        );
        const r = await this.email.sendLeadActivationEmail({ email: u.email, name, token });
        if (r?.success) {
          sent++;
          // Consomme une relance UNIQUEMENT si l'e-mail est parti (sinon retry samedi suivant).
          await this.dataSource.query(
            `UPDATE mazadtn.users
                SET activation_relance_count = COALESCE(activation_relance_count, 0) + 1,
                    activation_last_relance_at = NOW()
              WHERE id = $1`,
            [u.id],
          );
        } else {
          failed++;
        }
      } catch (e: any) {
        failed++;
        this.logger.warn(`[ActivationRelance] échec ${u.email}: ${e?.message}`);
      }
    }

    // Audit best-effort.
    try {
      await this.dataSource.query(
        `INSERT INTO mazadtn.activity_logs (action, entity, actor_role, category, severity, snapshot_after)
         VALUES ('activation_reminder', 'users', 'system', 'crm', 'INFO', $1::jsonb)`,
        [JSON.stringify({ eligible, sent, failed })],
      );
    } catch { /* audit non critique */ }

    this.logger.log(`[ActivationRelance] éligibles=${eligible} envoyés=${sent} échecs=${failed}`);
    return { dryRun: false, eligible, sent, failed };
  }
}
