import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { SupportNotification } from './entities/support-notification.entity';
import { EmailService } from '../email/email.service';
import { SmsService } from '../sms/sms.service';

export interface NotifyInput {
  recipientId: string;
  ticketId?: string | null;
  eventType: string; // ticket_created / message_added / assigned / status_changed / closed / reopened / document_requested / escalated
  title: string;
  body?: string | null;
  recipientEmail?: string | null;
  recipientPhone?: string | null;
}

/**
 * F1.3 multi-espaces — RG-050 Notifications.
 *
 * Canal INTERNE obligatoire (table support_notifications). Email/SMS optionnels,
 * gatés par app_settings (email.enabled / sms.enabled) — best-effort, ne bloquent jamais.
 */
@Injectable()
export class SupportNotificationsService {
  private readonly logger = new Logger(SupportNotificationsService.name);

  constructor(
    @InjectRepository(SupportNotification)
    private readonly notifRepo: Repository<SupportNotification>,
    private readonly dataSource: DataSource,
    private readonly emailService: EmailService,
    private readonly smsService: SmsService,
  ) {}

  /** Crée la notification interne + déclenche email/sms si configurés. */
  async notify(input: NotifyInput): Promise<void> {
    if (!input.recipientId) return;
    // 1) Canal interne (obligatoire)
    try {
      await this.notifRepo.save(
        this.notifRepo.create({
          userId: input.recipientId,
          ticketId: input.ticketId ?? null,
          eventType: input.eventType,
          title: input.title,
          body: input.body ?? null,
          isRead: false,
        }),
      );
    } catch (e: any) {
      this.logger.warn(`notif interne échouée: ${e?.message}`);
    }

    // 2) Canaux optionnels (email / sms) selon app_settings.
    let cfg: Record<string, string> = {};
    try {
      const rows = await this.dataSource.query(
        `SELECT key, value FROM mazadtn.app_settings WHERE key IN ('email.enabled','sms.enabled')`,
      );
      for (const r of rows) cfg[r.key] = r.value || '';
    } catch {
      /* settings indisponibles → on s'en tient à l'interne */
    }

    let email = input.recipientEmail;
    let phone = input.recipientPhone;
    if ((!email || !phone) && input.recipientId) {
      try {
        const u = await this.dataSource.query(
          `SELECT email, phone, phone_mobile FROM mazadtn.users WHERE id = $1 LIMIT 1`,
          [input.recipientId],
        );
        email = email || u?.[0]?.email || null;
        phone = phone || u?.[0]?.phone || u?.[0]?.phone_mobile || null;
      } catch {
        /* lookup best-effort */
      }
    }

    if (cfg['email.enabled'] === 'true' && email) {
      try {
        await this.emailService.send({
          to: email,
          subject: `[Support MazadTN] ${input.title}`,
          html: `<p>${input.title}</p>${input.body ? `<p>${input.body}</p>` : ''}<p>Connectez-vous à votre espace MazadTN pour consulter le ticket.</p>`,
        });
      } catch (e: any) {
        this.logger.warn(`email notif échoué: ${e?.message}`);
      }
    }
    if (cfg['sms.enabled'] === 'true' && phone) {
      try {
        await this.smsService.send(phone, `MazadTN Support: ${input.title}`);
      } catch (e: any) {
        this.logger.warn(`sms notif échoué: ${e?.message}`);
      }
    }
  }

  async listForUser(userId: string, unreadOnly = false) {
    const where: any = { userId };
    if (unreadOnly) where.isRead = false;
    const rows = await this.notifRepo.find({ where, order: { createdAt: 'DESC' }, take: 100 });
    const unread = await this.notifRepo.count({ where: { userId, isRead: false } });
    return { unread, items: rows };
  }

  async markRead(userId: string, id: string) {
    const n = await this.notifRepo.findOne({ where: { id, userId } });
    if (n && !n.isRead) {
      n.isRead = true;
      await this.notifRepo.save(n);
    }
    return { ok: true };
  }

  async markAllRead(userId: string) {
    await this.notifRepo
      .createQueryBuilder()
      .update(SupportNotification)
      .set({ isRead: true })
      .where('user_id = :u AND is_read = false', { u: userId })
      .execute();
    return { ok: true };
  }
}
