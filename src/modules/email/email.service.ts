import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppSetting } from '../settings/entities/app-setting.entity';
import * as nodemailer from 'nodemailer';
import { Payment } from '../payments/entities/payment.entity';
import { buildBuyerAvisHtml, buildAvisQrDataUri } from '../../common/buyer-avis.template';

export interface SendMailOptions {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  fromAccount?: 'alerts' | 'noreply'; // defaults to main account
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  constructor(
    @InjectRepository(AppSetting)
    private readonly settingsRepo: Repository<AppSetting>,
  ) {}

  private async getConfig(): Promise<Record<string, string>> {
    const rows = await this.settingsRepo.find();
    const map: Record<string, string> = {};
    rows.forEach((r) => { map[r.key] = r.value || ''; });
    return map;
  }

  /** Crée un transporter nodemailer à partir d'une config partielle */
  private buildTransporter(
    cfg: Record<string, string>,
    userKey: string,
    passKey: string,
  ): nodemailer.Transporter | null {
    const host   = cfg['email.smtp_host'];
    const port   = parseInt(cfg['email.smtp_port'] || '587', 10);
    const secure = cfg['email.smtp_secure'] === 'true';
    const user   = cfg[userKey];
    const pass   = cfg[passKey];

    if (!host || !user || !pass) return null;

    return nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
      // In production, reject untrusted TLS certificates; relax only in dev
      tls: { rejectUnauthorized: process.env.NODE_ENV === 'production' },
    });
  }

  private async createTransporter(): Promise<nodemailer.Transporter | null> {
    const cfg = await this.getConfig();
    if (cfg['email.enabled'] !== 'true') {
      this.logger.warn('Email disabled — skipping send');
      return null;
    }
    const t = this.buildTransporter(cfg, 'email.smtp_user', 'email.smtp_password');
    if (!t) this.logger.warn('SMTP not fully configured — missing host/user/password');
    return t;
  }

  /** Transporter dédié aux alertes (alerte@mazadtn.com) */
  private async createAlertsTransporter(): Promise<nodemailer.Transporter | null> {
    const cfg = await this.getConfig();
    if (cfg['email.enabled'] !== 'true') return null;
    const alertUser = cfg['email.alerts_smtp_user'];
    const alertPass = cfg['email.alerts_smtp_password'];
    if (alertUser && alertPass) {
      return this.buildTransporter(cfg, 'email.alerts_smtp_user', 'email.alerts_smtp_password');
    }
    return this.buildTransporter(cfg, 'email.smtp_user', 'email.smtp_password');
  }

  /** Transporter dédié no-reply (no.reply@mazadtn.com) — validation inscription + reset mdp */
  private async createNoReplyTransporter(): Promise<nodemailer.Transporter | null> {
    const cfg = await this.getConfig();
    if (cfg['email.enabled'] !== 'true') return null;
    const user = cfg['email.noreply_smtp_user'];
    const pass = cfg['email.noreply_smtp_password'];
    if (user && pass) {
      return this.buildTransporter(cfg, 'email.noreply_smtp_user', 'email.noreply_smtp_password');
    }
    // Fallback sur compte principal
    return this.buildTransporter(cfg, 'email.smtp_user', 'email.smtp_password');
  }

  async getSmtpStatus(): Promise<{ enabled: boolean; host: string; port: number; user: string; fromName: string; fromAddress: string }> {
    const cfg = await this.getConfig();
    return {
      enabled: cfg['email.enabled'] === 'true',
      host: cfg['email.smtp_host'] || '',
      port: parseInt(cfg['email.smtp_port'] || '587', 10),
      user: cfg['email.smtp_user'] || '',
      fromName: cfg['email.from_name'] || 'MazadTN',
      fromAddress: cfg['email.from_address'] || '',
    };
  }

  /**
   * PALIER 2.8 — KILL-SWITCH global d'envoi (fail-closed). Gate AU-DESSUS de
   * `email.enabled` (app_settings). Parsing strict ; toute valeur invalide → false.
   *  - EMAIL_SEND_ENABLED='true'  → envoi autorisé (sous réserve de email.enabled + SMTP) ;
   *  - EMAIL_SEND_ENABLED='false' → AUCUN envoi (campagne de validation) ;
   *  - absent → défaut par environnement : true en production (comportement inchangé),
   *    false partout ailleurs (test/e2e/dev/préprod) — jamais de défaut implicite dangereux.
   */
  private isEmailSendEnabled(): boolean {
    const raw = process.env.EMAIL_SEND_ENABLED;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    if (raw != null && String(raw).trim() !== '') {
      this.logger.warn(`EMAIL_SEND_ENABLED invalide ("${raw}") → traité comme false (fail-closed)`);
      return false;
    }
    // Absent → défaut par environnement. ATTENTION : NODE_ENV vaut 'prod' en production
    // MazadTN (pas 'production') → accepter les deux pour NE PAS couper les emails commerciaux.
    return ['prod', 'production'].includes(String(process.env.NODE_ENV || ''));
  }

  async send(opts: SendMailOptions): Promise<{ success: boolean; error?: string }> {
    // KILL-SWITCH fail-closed : ne JAMAIS quitter la plateforme si désactivé.
    // Journalise uniquement des métadonnées (destinataire + sujet), jamais de secret.
    if (!this.isEmailSendEnabled()) {
      this.logger.warn(
        `Email SKIPPED (EMAIL_SEND_DISABLED) → to=${Array.isArray(opts.to) ? opts.to.join(',') : opts.to} subject="${opts.subject}"`,
      );
      return { success: false, error: 'EMAIL_SEND_DISABLED' };
    }
    try {
      const cfg = await this.getConfig();

      let transporter: nodemailer.Transporter | null;
      let fromName: string;
      let fromAddress: string;

      if (opts.fromAccount === 'alerts') {
        transporter = await this.createAlertsTransporter();
        fromName    = cfg['email.alerts_from_name']    || 'MazadTN Alertes';
        fromAddress = cfg['email.alerts_from_address'] || cfg['email.alerts_smtp_user'] || '';
      } else if (opts.fromAccount === 'noreply') {
        transporter = await this.createNoReplyTransporter();
        fromName    = cfg['email.noreply_from_name']    || 'MazadTN';
        fromAddress = cfg['email.noreply_from_address'] || cfg['email.noreply_smtp_user'] || '';
      } else {
        transporter = await this.createTransporter();
        fromName    = cfg['email.from_name']    || 'MazadTN';
        fromAddress = cfg['email.from_address'] || cfg['email.smtp_user'] || '';
      }

      if (!transporter) {
        return { success: false, error: 'Email désactivé ou SMTP non configuré' };
      }

      await transporter.sendMail({
        from: `"${fromName}" <${fromAddress}>`,
        to: Array.isArray(opts.to) ? opts.to.join(', ') : opts.to,
        subject: opts.subject,
        html: opts.html,
        text: opts.text,
      });

      this.logger.log(`Email sent [${opts.fromAccount || 'MAIN'}] to ${opts.to}: ${opts.subject}`);
      return { success: true };
    } catch (err: any) {
      this.logger.error(`Email send failed: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  async testConnection(): Promise<{ success: boolean; error?: string }> {
    try {
      const transporter = await this.createTransporter();
      if (!transporter) return { success: false, error: 'Email désactivé ou SMTP non configuré' };
      await transporter.verify();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  async testAlertsConnection(): Promise<{ success: boolean; error?: string }> {
    try {
      const transporter = await this.createAlertsTransporter();
      if (!transporter) return { success: false, error: 'Compte alertes non configuré' };
      await transporter.verify();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  async testNoReplyConnection(): Promise<{ success: boolean; error?: string }> {
    try {
      const transporter = await this.createNoReplyTransporter();
      if (!transporter) return { success: false, error: 'Compte no-reply non configuré' };
      await transporter.verify();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  // ── Templates ──────────────────────────────────────────────────────────────

  /** Envoi de l'email de relance paiement avec facture HTML intégrée */
  async sendPaymentReminderEmail(
    payment: Payment,
    banking?: {
      beneficiaryName?: string | null;
      bankName?: string | null;
      iban?: string | null;
      bankBranch?: string | null;
    } | null,
  ): Promise<{ success: boolean; error?: string }> {
    const isPaid    = payment.status === 'paid';
    const invoiceNo = payment.invoiceNumber || `AP-${payment.id.slice(0, 8).toUpperCase()}`;

    // Bordereau acheteur PROFORMA (modèle courtier) — template PARTAGÉ avec le PDF téléchargeable.
    const qrDataUri = await buildAvisQrDataUri(payment);
    const html = buildBuyerAvisHtml(payment, banking, { qrDataUri });

    const subject = isPaid
      ? `Bordereau acheteur acquitté ${invoiceNo} — ${payment.lotTitle || 'Lot'} | MazadTN`
      : `🔔 Bordereau acheteur ${invoiceNo} — Règlement attendu | MazadTN`;

    return this.send({ to: payment.winnerEmail, subject, html });
  }

  async sendOutbidNotification(opts: {
    buyerEmail: string;
    buyerName: string;
    lotTitle: string;
    lotId: string;
    currentPrice: number;
    outbidBy: string;
  }): Promise<{ success: boolean; error?: string }> {
    const cfg = await this.getConfig();
    if (cfg['email.notify_outbid'] !== 'true') {
      return { success: false, error: 'Notification surenchère désactivée' };
    }

    const frontendUrl = process.env.FRONTEND_URL || 'https://mazadtn.com';
    const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;">
  <div style="max-width:580px;margin:30px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
    <div style="background:linear-gradient(135deg,#1e3a8a,#1d4ed8);padding:24px 32px;">
      <div style="color:#fff;font-size:22px;font-weight:900;">MazadTN</div>
      <div style="color:#93c5fd;font-size:12px;">Enchères en ligne — Tunisie</div>
    </div>
    <div style="padding:28px 32px;">
      <div style="background:#fef3c7;border:2px solid #f59e0b;border-radius:12px;padding:14px 18px;margin-bottom:20px;display:flex;align-items:center;gap:10px;">
        <span style="font-size:24px;">⚡</span>
        <div>
          <div style="font-weight:800;color:#92400e;font-size:15px;">Vous avez été surenchéri !</div>
          <div style="color:#b45309;font-size:12px;margin-top:2px;">Une meilleure offre a été placée sur ce lot.</div>
        </div>
      </div>
      <p style="color:#1e293b;font-size:14px;margin:0 0 16px;">Bonjour <strong>${opts.buyerName || opts.buyerEmail}</strong>,</p>
      <div style="background:#f8fafc;border-radius:10px;padding:16px 20px;margin-bottom:20px;">
        <div style="font-size:13px;color:#64748b;margin-bottom:4px;">Lot concerné</div>
        <div style="font-weight:700;color:#1e293b;font-size:15px;">${opts.lotTitle}</div>
        <div style="margin-top:10px;font-size:13px;color:#64748b;">Prix actuel</div>
        <div style="font-weight:900;color:#1d4ed8;font-size:20px;">${opts.currentPrice.toLocaleString('fr-TN')} TND</div>
      </div>
      <a href="${frontendUrl}/lot/${opts.lotId}"
         style="display:block;text-align:center;background:#1d4ed8;color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:14px 24px;border-radius:10px;margin-bottom:20px;">
        Enchérir à nouveau →
      </a>
      <p style="color:#94a3b8;font-size:11px;text-align:center;margin:0;">
        MazadTN — Plateforme d'enchères en ligne, Tunisie 🇹🇳
      </p>
    </div>
  </div>
</body>
</html>`;

    return this.send({
      to: opts.buyerEmail,
      subject: `⚡ Vous avez été surenchéri sur "${opts.lotTitle}" | MazadTN`,
      html,
    });
  }

  async sendHighestBidderNotification(opts: {
    buyerEmail: string;
    buyerName: string;
    lotTitle: string;
    lotId: string;
    amount: number;
    isFirstBid: boolean;
    reserveNotMet?: boolean; // true = en tête mais SOUS le prix de réserve
  }): Promise<{ success: boolean; error?: string }> {
    const cfg = await this.getConfig();
    if (cfg['email.notify_bids'] === 'false') {
      return { success: false, error: 'Notification enchères désactivée' };
    }

    const frontendUrl = process.env.FRONTEND_URL || 'https://mazadtn.com';
    const priceStr = opts.amount.toLocaleString('fr-TN', { minimumFractionDigits: 3 });
    const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;">
  <div style="max-width:580px;margin:30px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
    <div style="background:linear-gradient(135deg,#1e3a8a,#1d4ed8);padding:24px 32px;">
      <div style="color:#fff;font-size:22px;font-weight:900;">MazadTN</div>
      <div style="color:#93c5fd;font-size:12px;">Enchères en ligne — Tunisie</div>
    </div>
    <div style="padding:28px 32px;">
      <div style="background:#dcfce7;border:2px solid #16a34a;border-radius:12px;padding:14px 18px;margin-bottom:20px;display:flex;align-items:center;gap:10px;">
        <span style="font-size:28px;">🏆</span>
        <div>
          <div style="font-weight:800;color:#14532d;font-size:15px;">Vous êtes le meilleur enchérisseur !</div>
          <div style="color:#166534;font-size:12px;margin-top:2px;">${opts.isFirstBid ? 'Votre offre a été enregistrée.' : 'Votre enchère est actuellement la plus haute.'}</div>
        </div>
      </div>
      ${opts.reserveNotMet ? `<div style="background:#fef3c7;border:1px solid #d97706;border-radius:10px;padding:10px 14px;margin-bottom:20px;">
        <div style="color:#92400e;font-size:12px;font-weight:700;">⚠️ Réserve non encore atteinte</div>
        <div style="color:#b45309;font-size:12px;margin-top:2px;">Être en tête ne garantit pas l'adjudication : si le prix de réserve fixé par le vendeur n'est pas atteint à la clôture, le lot ne sera pas vendu.</div>
      </div>` : ''}
      <p style="color:#1e293b;font-size:14px;margin:0 0 16px;">Bonjour <strong>${opts.buyerName || opts.buyerEmail}</strong>,</p>
      <div style="background:#f8fafc;border-radius:10px;padding:16px 20px;margin-bottom:20px;">
        <div style="font-size:13px;color:#64748b;margin-bottom:4px;">Lot concerné</div>
        <div style="font-weight:700;color:#1e293b;font-size:15px;">${opts.lotTitle}</div>
        <div style="margin-top:10px;font-size:13px;color:#64748b;">Votre enchère</div>
        <div style="font-weight:900;color:#16a34a;font-size:22px;">${priceStr} TND</div>
      </div>
      <p style="color:#475569;font-size:13px;margin:0 0 20px;">Restez attentif — d'autres enchérisseurs peuvent surenchérir. Vous serez notifié immédiatement si c'est le cas.</p>
      <a href="${frontendUrl}/lot/${opts.lotId}"
         style="display:block;text-align:center;background:#1d4ed8;color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:14px 24px;border-radius:10px;margin-bottom:20px;">
        Suivre l'enchère →
      </a>
      <p style="color:#94a3b8;font-size:11px;text-align:center;margin:0;">
        MazadTN — Plateforme d'enchères en ligne, Tunisie 🇹🇳
      </p>
    </div>
  </div>
</body>
</html>`;

    return this.send({
      to: opts.buyerEmail,
      subject: `🏆 Vous êtes le meilleur enchérisseur sur "${opts.lotTitle}" | MazadTN`,
      html,
    });
  }

  async sendAlertNotification(opts: {
    buyerEmail: string;
    buyerName: string;
    alertKeyword: string;
    lotTitle: string;
    lotId: string;
    price: number;
  }): Promise<{ success: boolean; error?: string }> {
    const cfg = await this.getConfig();
    if (cfg['email.notify_alerts'] !== 'true') {
      return { success: false, error: 'Notification alertes désactivée' };
    }

    const frontendUrl = process.env.FRONTEND_URL || 'https://mazadtn.com';
    const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;">
  <div style="max-width:580px;margin:30px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
    <div style="background:linear-gradient(135deg,#1e3a8a,#1d4ed8);padding:24px 32px;">
      <div style="color:#fff;font-size:22px;font-weight:900;">MazadTN</div>
      <div style="color:#93c5fd;font-size:12px;">Enchères en ligne — Tunisie</div>
    </div>
    <div style="padding:28px 32px;">
      <div style="background:#dcfce7;border:2px solid #16a34a;border-radius:12px;padding:14px 18px;margin-bottom:20px;">
        <div style="font-weight:800;color:#14532d;font-size:15px;">🔔 Nouvelle alerte lot disponible !</div>
        <div style="color:#15803d;font-size:12px;margin-top:2px;">Un lot correspondant à votre alerte "<strong>${opts.alertKeyword}</strong>" est maintenant disponible.</div>
      </div>
      <div style="background:#f8fafc;border-radius:10px;padding:16px 20px;margin-bottom:20px;">
        <div style="font-weight:700;color:#1e293b;font-size:15px;">${opts.lotTitle}</div>
        <div style="margin-top:8px;color:#64748b;font-size:13px;">Prix de départ</div>
        <div style="font-weight:900;color:#1d4ed8;font-size:18px;">${opts.price.toLocaleString('fr-TN')} TND</div>
      </div>
      <a href="${frontendUrl}/lot/${opts.lotId}"
         style="display:block;text-align:center;background:#16a34a;color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:14px 24px;border-radius:10px;margin-bottom:20px;">
        Voir le lot →
      </a>
      <p style="color:#94a3b8;font-size:11px;text-align:center;">MazadTN 🇹🇳</p>
    </div>
  </div>
</body>
</html>`;

    return this.send({
      to: opts.buyerEmail,
      subject: `🔔 Nouveau lot disponible pour votre alerte "${opts.alertKeyword}" | MazadTN`,
      html,
      fromAccount: 'alerts',
    });
  }

  async sendAccountValidationEmail(opts: {
    email: string;
    name: string;
    code: string;
  }): Promise<{ success: boolean; error?: string }> {
    const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;">
  <div style="max-width:580px;margin:30px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
    <div style="background:linear-gradient(135deg,#1e3a8a,#1d4ed8);padding:24px 32px;">
      <div style="color:#fff;font-size:22px;font-weight:900;">MazadTN</div>
      <div style="color:#93c5fd;font-size:12px;">Enchères en ligne — Tunisie</div>
    </div>
    <div style="padding:32px;">
      <div style="background:#dbeafe;border:2px solid #3b82f6;border-radius:12px;padding:16px 20px;margin-bottom:24px;">
        <div style="font-weight:800;color:#1e3a8a;font-size:15px;">✉️ Validez votre adresse email</div>
        <div style="color:#1d4ed8;font-size:12px;margin-top:4px;">Saisissez ce code lors de votre prochaine connexion.</div>
      </div>
      <p style="color:#1e293b;font-size:14px;margin:0 0 8px;">Bonjour <strong>${opts.name}</strong>,</p>
      <p style="color:#475569;font-size:14px;margin:0 0 24px;">
        Merci de vous être inscrit sur <strong>MazadTN</strong>. Pour activer votre compte, saisissez le code ci-dessous lors de votre connexion.
      </p>
      <!-- Code de validation -->
      <div style="text-align:center;margin:0 0 24px;">
        <div style="display:inline-block;background:#f0f9ff;border:2px dashed #1d4ed8;border-radius:16px;padding:20px 40px;">
          <div style="color:#64748b;font-size:12px;font-weight:600;letter-spacing:0.1em;margin-bottom:8px;">CODE DE VALIDATION</div>
          <div style="color:#1e3a8a;font-size:42px;font-weight:900;letter-spacing:0.25em;font-family:monospace;">${opts.code}</div>
          <div style="color:#94a3b8;font-size:11px;margin-top:8px;">Valable <strong>1 heure</strong></div>
        </div>
      </div>
      <p style="color:#475569;font-size:13px;margin:0 0 16px;">
        Retournez sur la page de connexion MazadTN et saisissez ce code à 6 chiffres pour valider votre compte définitivement.
      </p>
      <p style="color:#94a3b8;font-size:12px;margin:0 0 8px;">
        Si vous n'avez pas créé de compte sur MazadTN, ignorez cet email.
      </p>
      <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0 16px;">
      <p style="color:#94a3b8;font-size:11px;text-align:center;margin:0;">
        MazadTN — Plateforme d'enchères en ligne, Tunisie 🇹🇳
      </p>
    </div>
  </div>
</body>
</html>`;

    return this.send({
      to: opts.email,
      subject: `${opts.code} — Votre code de validation MazadTN`,
      html,
      fromAccount: 'noreply',
    });
  }

  async sendPasswordResetEmail(opts: {
    email: string;
    name: string;
    token: string;
  }): Promise<{ success: boolean; error?: string }> {
    const frontendUrl = process.env.FRONTEND_URL || 'https://mazadtn.com';
    const link = `${frontendUrl}/reset-password?token=${opts.token}`;

    const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;">
  <div style="max-width:580px;margin:30px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
    <div style="background:linear-gradient(135deg,#1e3a8a,#1d4ed8);padding:24px 32px;">
      <div style="color:#fff;font-size:22px;font-weight:900;">MazadTN</div>
      <div style="color:#93c5fd;font-size:12px;">Enchères en ligne — Tunisie</div>
    </div>
    <div style="padding:32px;">
      <div style="background:#fef3c7;border:2px solid #f59e0b;border-radius:12px;padding:16px 20px;margin-bottom:24px;">
        <div style="font-weight:800;color:#92400e;font-size:15px;">🔑 Réinitialisation de mot de passe</div>
        <div style="color:#b45309;font-size:12px;margin-top:4px;">Vous avez demandé à réinitialiser votre mot de passe.</div>
      </div>
      <p style="color:#1e293b;font-size:14px;margin:0 0 8px;">Bonjour <strong>${opts.name}</strong>,</p>
      <p style="color:#475569;font-size:14px;margin:0 0 24px;">
        Nous avons reçu une demande de réinitialisation du mot de passe de votre compte <strong>MazadTN</strong>.
        Cliquez sur le bouton ci-dessous pour définir un nouveau mot de passe.
      </p>
      <a href="${link}"
         style="display:block;text-align:center;background:#f59e0b;color:#fff;text-decoration:none;font-weight:700;font-size:15px;padding:16px 24px;border-radius:12px;margin-bottom:24px;">
        Réinitialiser mon mot de passe →
      </a>
      <p style="color:#94a3b8;font-size:12px;margin:0 0 8px;">
        Ce lien est valable <strong>1 heure</strong>. Si vous n'avez pas demandé cette réinitialisation, ignorez cet email.
      </p>
      <p style="color:#cbd5e1;font-size:11px;margin:0;">
        Lien alternatif : <a href="${link}" style="color:#93c5fd;">${link}</a>
      </p>
      <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0 16px;">
      <p style="color:#94a3b8;font-size:11px;text-align:center;margin:0;">
        MazadTN — Plateforme d'enchères en ligne, Tunisie 🇹🇳
      </p>
    </div>
  </div>
</body>
</html>`;

    return this.send({
      to: opts.email,
      subject: '🔑 Réinitialisation de votre mot de passe MazadTN',
      html,
      fromAccount: 'noreply',
    });
  }

  // ── Invitation d'activation (lead importé ex. Facebook) ───────────────────
  // Réutilise le lien /reset-password?token= (la page de définition de mot de passe
  // existante) : l'utilisateur définit son mot de passe → compte activé + e-mail vérifié.
  async sendLeadActivationEmail(opts: {
    email: string;
    name: string;
    token: string;
  }): Promise<{ success: boolean; error?: string }> {
    const frontendUrl = process.env.FRONTEND_URL || 'https://mazadtn.com';
    const link = `${frontendUrl}/reset-password?token=${opts.token}`;

    const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;">
  <div style="max-width:580px;margin:30px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
    <div style="background:linear-gradient(135deg,#1e3a8a,#1d4ed8);padding:24px 32px;">
      <div style="color:#fff;font-size:22px;font-weight:900;">MazadTN</div>
      <div style="color:#93c5fd;font-size:12px;">Enchères en ligne — Tunisie</div>
    </div>
    <div style="padding:32px;">
      <div style="background:#dbeafe;border:2px solid #1d4ed8;border-radius:12px;padding:16px 20px;margin-bottom:24px;">
        <div style="font-weight:800;color:#1e3a8a;font-size:15px;">👋 Bienvenue sur MazadTN</div>
        <div style="color:#1d4ed8;font-size:12px;margin-top:4px;">Activez votre compte en définissant votre mot de passe.</div>
      </div>
      <p style="color:#1e293b;font-size:14px;margin:0 0 8px;">Bonjour <strong>${opts.name}</strong>,</p>
      <p style="color:#475569;font-size:14px;margin:0 0 24px;">
        Suite à votre intérêt pour <strong>MazadTN</strong>, un compte a été préparé pour vous.
        Pour l'activer et accéder aux enchères, définissez votre mot de passe en cliquant ci-dessous.
      </p>
      <a href="${link}"
         style="display:block;text-align:center;background:#1d4ed8;color:#fff;text-decoration:none;font-weight:700;font-size:15px;padding:16px 24px;border-radius:12px;margin-bottom:24px;">
        Activer mon compte →
      </a>
      <p style="color:#94a3b8;font-size:12px;margin:0 0 8px;">
        Si vous ne souhaitez pas de compte MazadTN, ignorez simplement cet e-mail.
      </p>
      <p style="color:#cbd5e1;font-size:11px;margin:0;">
        Lien alternatif : <a href="${link}" style="color:#93c5fd;">${link}</a>
      </p>
      <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0 16px;">
      <p style="color:#94a3b8;font-size:11px;text-align:center;margin:0;">
        MazadTN — Plateforme d'enchères en ligne, Tunisie 🇹🇳
      </p>
    </div>
  </div>
</body>
</html>`;

    return this.send({
      to: opts.email,
      subject: '👋 Activez votre compte MazadTN',
      html,
      fromAccount: 'noreply',
    });
  }

  // ── Lot remporté — email au gagnant ──────────────────────────────────────

  async sendLotWonEmail(opts: {
    winnerEmail: string;
    winnerName: string;
    lotTitle: string;
    lotId: string;
    amount: number;
    paymentDeadline?: Date | string;
    // Banking Configuration Center — bloc coordonnées bancaires (issu du snapshot immuable).
    banking?: import('../banking-configuration/banking-email-payload.builder').BankingEmailData;
    // Template bilingue (arabe RTL d'abord, puis français) — activé par le worker si le flag l'exige.
    bilingual?: boolean;
  }): Promise<{ success: boolean; error?: string }> {
    const cfg = await this.getConfig();
    if (cfg['email.notify_lot_won'] === 'false') {
      return { success: false, error: 'Notification lot remporté désactivée' };
    }

    // Template BILINGUE (arabe puis français) — quand des coordonnées bancaires sont jointes et que
    // le mode bilingue est demandé, on rend l'e-mail complet AR→FR (HTML + texte).
    if (opts.banking && opts.bilingual) {
      const b = require('../banking-configuration/banking-email-payload.builder');
      const data = { ...opts.banking, winnerName: opts.winnerName, lotTitle: opts.lotTitle, amount: opts.amount };
      return this.send({
        to: opts.winnerEmail,
        subject: b.winnerEmailBilingualSubject(opts.banking.lotNumber ?? null),
        html: b.winnerEmailBilingualHtml(data),
        text: b.winnerEmailBilingualText(data),
      });
    }

    const frontendUrl = process.env.FRONTEND_URL || 'https://mazadtn.com';
    const priceStr = opts.amount.toLocaleString('fr-TN', { minimumFractionDigits: 3 });
    const deadlineStr = opts.paymentDeadline
      ? new Date(opts.paymentDeadline).toLocaleDateString('fr-TN', { year: 'numeric', month: 'long', day: 'numeric' })
      : null;

    const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;">
  <div style="max-width:580px;margin:30px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
    <div style="background:linear-gradient(135deg,#0d4f7c,#1476b0);padding:24px 32px;">
      <div style="color:#fff;font-size:22px;font-weight:900;">MazadTN</div>
      <div style="color:#93c5fd;font-size:12px;">Enchères en ligne — Tunisie</div>
    </div>
    <div style="padding:28px 32px;">
      <div style="background:#dcfce7;border:2px solid #16a34a;border-radius:12px;padding:14px 18px;margin-bottom:20px;">
        <div style="font-weight:800;color:#14532d;font-size:16px;">🏆 Lot remporté !</div>
        <div style="color:#166534;font-size:13px;margin-top:4px;">Félicitations, vous avez remporté ce lot aux enchères.</div>
      </div>
      <p style="color:#1e293b;font-size:14px;margin:0 0 16px;">Bonjour <strong>${opts.winnerName || opts.winnerEmail}</strong>,</p>
      <div style="background:#f8fafc;border-radius:10px;padding:16px 20px;margin-bottom:20px;border-left:4px solid #0d4f7c;">
        <div style="font-size:12px;color:#64748b;font-weight:600;text-transform:uppercase;margin-bottom:4px;">Lot remporté</div>
        <div style="font-weight:700;color:#1e293b;font-size:15px;">${opts.lotTitle}</div>
        <div style="margin-top:12px;font-size:13px;color:#64748b;">Montant adjugé</div>
        <div style="font-weight:900;color:#0d4f7c;font-size:22px;">${priceStr} TND</div>
        ${deadlineStr ? `<div style="margin-top:10px;font-size:12px;color:#dc2626;font-weight:600;">Date limite de paiement : ${deadlineStr}</div>` : ''}
      </div>
      ${opts.banking ? require('../banking-configuration/banking-email-payload.builder').bankingBlockHtml(opts.banking) : ''}
      <a href="${frontendUrl}/mes-achats"
         style="display:block;text-align:center;background:linear-gradient(135deg,#0d4f7c,#1476b0);color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:14px 24px;border-radius:10px;margin-bottom:20px;">
        Voir mes achats →
      </a>
      <p style="color:#94a3b8;font-size:11px;text-align:center;margin:0;">
        MazadTN — Plateforme d'enchères en ligne, Tunisie 🇹🇳
      </p>
    </div>
  </div>
</body>
</html>`;

    return this.send({
      to: opts.winnerEmail,
      subject: `🏆 Félicitations ! Vous avez remporté "${opts.lotTitle}" | MazadTN`,
      html,
      // Version texte brut quand des coordonnées bancaires sont jointes (RIB sensible).
      text: opts.banking
        ? require('../banking-configuration/banking-email-payload.builder').winnerEmailPlainText({
            ...opts.banking, winnerName: opts.winnerName, lotTitle: opts.lotTitle, amount: opts.amount,
          })
        : undefined,
    });
  }

  // ── Code de retrait — email à l'acheteur après paiement ───────────────────

  async sendPickupCodeEmail(opts: {
    email: string;
    name: string;
    lotTitle: string;
    lotNumber?: string | null;
    code: string;
  }): Promise<{ success: boolean; error?: string }> {
    const frontendUrl = process.env.FRONTEND_URL || 'https://mazadtn.com';
    const ref = opts.lotNumber ? ` (Lot n°${opts.lotNumber})` : '';
    const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;">
  <div style="max-width:580px;margin:30px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
    <div style="background:linear-gradient(135deg,#0d4f7c,#1476b0);padding:24px 32px;">
      <div style="color:#fff;font-size:22px;font-weight:900;">MazadTN</div>
      <div style="color:#93c5fd;font-size:12px;">Enchères en ligne — Tunisie</div>
    </div>
    <div style="padding:28px 32px;">
      <p style="color:#1e293b;font-size:14px;margin:0 0 16px;">Bonjour <strong>${opts.name}</strong>,</p>
      <p style="color:#1e293b;font-size:14px;margin:0 0 18px;">Votre paiement a bien été enregistré. Voici votre <strong>code de retrait</strong> pour le lot <strong>${opts.lotTitle}</strong>${ref}.</p>
      <div style="background:#f8fafc;border:2px dashed #0d4f7c;border-radius:12px;padding:18px 20px;margin-bottom:20px;text-align:center;">
        <div style="font-size:12px;color:#64748b;font-weight:600;text-transform:uppercase;margin-bottom:8px;">Code de retrait</div>
        <div style="font-weight:900;color:#0d4f7c;font-size:34px;letter-spacing:6px;font-family:'Courier New',monospace;">${opts.code}</div>
      </div>
      <div style="background:#fef9c3;border:1px solid #fde047;border-radius:10px;padding:14px 18px;margin-bottom:20px;">
        <div style="color:#854d0e;font-size:13px;line-height:1.5;">
          🔐 <strong>Présentez ce code au vendeur</strong> lors du retrait de votre lot. Le vendeur le vérifiera pour confirmer la remise. <strong>Ne le communiquez à personne d'autre.</strong>
        </div>
      </div>
      <a href="${frontendUrl}/mes-achats"
         style="display:block;text-align:center;background:linear-gradient(135deg,#0d4f7c,#1476b0);color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:14px 24px;border-radius:10px;margin-bottom:20px;">
        Voir mes achats →
      </a>
      <p style="color:#94a3b8;font-size:11px;text-align:center;margin:0;">
        MazadTN — Plateforme d'enchères en ligne, Tunisie 🇹🇳
      </p>
    </div>
  </div>
</body>
</html>`;

    return this.send({
      to: opts.email,
      subject: `🔐 Votre code de retrait pour "${opts.lotTitle}" | MazadTN`,
      html,
    });
  }

  // ── Lot adjugé — email au vendeur ─────────────────────────────────────────

  async sendSellerLotSoldEmail(opts: {
    sellerEmail: string;
    sellerName: string;
    lotTitle: string;
    lotId: string;
    amount: number;
    winnerName: string;
  }): Promise<{ success: boolean; error?: string }> {
    const cfg = await this.getConfig();
    if (cfg['email.notify_seller_sold'] === 'false') {
      return { success: false, error: 'Notification vendeur lot vendu désactivée' };
    }

    const frontendUrl = process.env.FRONTEND_URL || 'https://mazadtn.com';
    const priceStr = opts.amount.toLocaleString('fr-TN', { minimumFractionDigits: 3 });

    const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;">
  <div style="max-width:580px;margin:30px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
    <div style="background:linear-gradient(135deg,#0d4f7c,#1476b0);padding:24px 32px;">
      <div style="color:#fff;font-size:22px;font-weight:900;">MazadTN</div>
      <div style="color:#93c5fd;font-size:12px;">Enchères en ligne — Tunisie</div>
    </div>
    <div style="padding:28px 32px;">
      <div style="background:#dcfce7;border:2px solid #16a34a;border-radius:12px;padding:14px 18px;margin-bottom:20px;">
        <div style="font-weight:800;color:#14532d;font-size:16px;">✅ Adjugé !</div>
        <div style="color:#166534;font-size:13px;margin-top:4px;">Votre lot a été vendu avec succès aux enchères.</div>
      </div>
      <p style="color:#1e293b;font-size:14px;margin:0 0 16px;">Bonjour <strong>${opts.sellerName || opts.sellerEmail}</strong>,</p>
      <div style="background:#f8fafc;border-radius:10px;padding:16px 20px;margin-bottom:20px;border-left:4px solid #16a34a;">
        <div style="font-size:12px;color:#64748b;font-weight:600;text-transform:uppercase;margin-bottom:4px;">Lot adjugé</div>
        <div style="font-weight:700;color:#1e293b;font-size:15px;">${opts.lotTitle}</div>
        <div style="margin-top:12px;font-size:13px;color:#64748b;">Prix d'adjudication</div>
        <div style="font-weight:900;color:#16a34a;font-size:22px;">${priceStr} TND</div>
        <div style="margin-top:10px;font-size:13px;color:#64748b;">Acheteur</div>
        <div style="font-weight:700;color:#1e293b;font-size:14px;">${opts.winnerName || 'Acheteur'}</div>
      </div>
      <a href="${frontendUrl}/espace-vendeur"
         style="display:block;text-align:center;background:linear-gradient(135deg,#0d4f7c,#1476b0);color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:14px 24px;border-radius:10px;margin-bottom:20px;">
        Voir mes ventes →
      </a>
      <p style="color:#94a3b8;font-size:11px;text-align:center;margin:0;">
        MazadTN — Plateforme d'enchères en ligne, Tunisie 🇹🇳
      </p>
    </div>
  </div>
</body>
</html>`;

    return this.send({
      to: opts.sellerEmail,
      subject: `✅ Votre lot "${opts.lotTitle}" a été adjugé | MazadTN`,
      html,
    });
  }

  // ── Réserve non atteinte — email NEUTRE au meilleur enchérisseur ──────────
  // Envoyé quand l'enchère se termine SOUS le prix de réserve : le lot n'est
  // PAS adjugé. Volontairement sans félicitation et SANS révéler le montant de
  // la réserve (information du vendeur). Remplace l'ancien mail « gagnant »
  // envoyé à tort.

  async sendReserveNotMetBuyerEmail(opts: {
    buyerEmail: string;
    buyerName: string;
    lotTitle: string;
    lotId: string;
    amount: number;
  }): Promise<{ success: boolean; error?: string }> {
    const cfg = await this.getConfig();
    if (cfg['email.notify_reserve_not_met'] === 'false') {
      return { success: false, error: 'Notification réserve non atteinte désactivée' };
    }

    const frontendUrl = process.env.FRONTEND_URL || 'https://mazadtn.com';
    const priceStr = opts.amount.toLocaleString('fr-TN', { minimumFractionDigits: 3 });
    const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;">
  <div style="max-width:580px;margin:30px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
    <div style="background:linear-gradient(135deg,#0d4f7c,#1476b0);padding:24px 32px;">
      <div style="color:#fff;font-size:22px;font-weight:900;">MazadTN</div>
      <div style="color:#93c5fd;font-size:12px;">Enchères en ligne — Tunisie</div>
    </div>
    <div style="padding:28px 32px;">
      <div style="background:#fef3c7;border:2px solid #d97706;border-radius:12px;padding:14px 18px;margin-bottom:20px;">
        <div style="font-weight:800;color:#92400e;font-size:15px;">Enchère terminée — réserve non atteinte</div>
        <div style="color:#b45309;font-size:12px;margin-top:2px;">Le prix de réserve fixé par le vendeur n'a pas été atteint. Le lot n'a pas été adjugé.</div>
      </div>
      <p style="color:#1e293b;font-size:14px;margin:0 0 16px;">Bonjour <strong>${opts.buyerName || opts.buyerEmail}</strong>,</p>
      <div style="background:#f8fafc;border-radius:10px;padding:16px 20px;margin-bottom:20px;">
        <div style="font-size:13px;color:#64748b;margin-bottom:4px;">Lot concerné</div>
        <div style="font-weight:700;color:#1e293b;font-size:15px;">${opts.lotTitle}</div>
        <div style="margin-top:10px;font-size:13px;color:#64748b;">Votre meilleure offre</div>
        <div style="font-weight:900;color:#475569;font-size:22px;">${priceStr} TND</div>
      </div>
      <p style="color:#475569;font-size:13px;margin:0 0 20px;">Vous n'avez <strong>aucun paiement</strong> à effectuer pour ce lot. Il pourra éventuellement être remis en vente ultérieurement.</p>
      <a href="${frontendUrl}/lots"
         style="display:block;text-align:center;background:#1d4ed8;color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:14px 24px;border-radius:10px;margin-bottom:20px;">
        Voir les autres lots →
      </a>
      <p style="color:#94a3b8;font-size:11px;text-align:center;margin:0;">
        MazadTN — Plateforme d'enchères en ligne, Tunisie 🇹🇳
      </p>
    </div>
  </div>
</body>
</html>`;

    return this.send({
      to: opts.buyerEmail,
      subject: `Enchère terminée — réserve non atteinte pour "${opts.lotTitle}" | MazadTN`,
      html,
    });
  }

  // ── Réserve non atteinte — email au vendeur ───────────────────────────────
  // Le vendeur a fixé la réserve : on peut la lui rappeler (contrairement à
  // l'acheteur).

  async sendReserveNotMetSellerEmail(opts: {
    sellerEmail: string;
    sellerName: string;
    lotTitle: string;
    lotId: string;
    amount: number;
    reservePrice?: number | null;
  }): Promise<{ success: boolean; error?: string }> {
    const cfg = await this.getConfig();
    if (cfg['email.notify_reserve_not_met'] === 'false') {
      return { success: false, error: 'Notification réserve non atteinte désactivée' };
    }

    const frontendUrl = process.env.FRONTEND_URL || 'https://mazadtn.com';
    const priceStr = opts.amount.toLocaleString('fr-TN', { minimumFractionDigits: 3 });
    const reserveStr =
      opts.reservePrice != null && Number.isFinite(Number(opts.reservePrice))
        ? Number(opts.reservePrice).toLocaleString('fr-TN', { minimumFractionDigits: 3 })
        : null;

    const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;">
  <div style="max-width:580px;margin:30px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
    <div style="background:linear-gradient(135deg,#0d4f7c,#1476b0);padding:24px 32px;">
      <div style="color:#fff;font-size:22px;font-weight:900;">MazadTN</div>
      <div style="color:#93c5fd;font-size:12px;">Enchères en ligne — Tunisie</div>
    </div>
    <div style="padding:28px 32px;">
      <div style="background:#fef3c7;border:2px solid #d97706;border-radius:12px;padding:14px 18px;margin-bottom:20px;">
        <div style="font-weight:800;color:#92400e;font-size:16px;">Réserve non atteinte</div>
        <div style="color:#b45309;font-size:13px;margin-top:4px;">L'enchère de votre lot est terminée sans atteindre le prix de réserve. Le lot n'a pas été adjugé.</div>
      </div>
      <p style="color:#1e293b;font-size:14px;margin:0 0 16px;">Bonjour <strong>${opts.sellerName || opts.sellerEmail}</strong>,</p>
      <div style="background:#f8fafc;border-radius:10px;padding:16px 20px;margin-bottom:20px;border-left:4px solid #d97706;">
        <div style="font-size:12px;color:#64748b;font-weight:600;text-transform:uppercase;margin-bottom:4px;">Lot concerné</div>
        <div style="font-weight:700;color:#1e293b;font-size:15px;">${opts.lotTitle}</div>
        <div style="margin-top:12px;font-size:13px;color:#64748b;">Meilleure offre reçue</div>
        <div style="font-weight:900;color:#475569;font-size:22px;">${priceStr} TND</div>
        ${reserveStr ? `<div style="margin-top:10px;font-size:13px;color:#64748b;">Prix de réserve</div><div style="font-weight:800;color:#92400e;font-size:16px;">${reserveStr} TND</div>` : ''}
      </div>
      <a href="${frontendUrl}/espace-vendeur"
         style="display:block;text-align:center;background:linear-gradient(135deg,#0d4f7c,#1476b0);color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:14px 24px;border-radius:10px;margin-bottom:20px;">
        Voir mes ventes →
      </a>
      <p style="color:#94a3b8;font-size:11px;text-align:center;margin:0;">
        MazadTN — Plateforme d'enchères en ligne, Tunisie 🇹🇳
      </p>
    </div>
  </div>
</body>
</html>`;

    return this.send({
      to: opts.sellerEmail,
      subject: `Réserve non atteinte pour "${opts.lotTitle}" | MazadTN`,
      html,
    });
  }

  // ── Seller review request (J+2 après paiement) ────────────────────────────

  async sendSellerReviewRequestEmail(opts: {
    buyerEmail: string;
    buyerName: string;
    lotTitle: string;
    lotId: string;
    sellerName: string;
    paymentId: string;
  }): Promise<{ success: boolean; error?: string }> {
    const frontendUrl = process.env.FRONTEND_URL || 'https://mazadtn.com';
    const reviewUrl = `${frontendUrl}/mes-achats?review=${opts.paymentId}`;

    const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,sans-serif;">
  <div style="max-width:580px;margin:30px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
    <div style="background:linear-gradient(135deg,#0d4f7c,#1476b0);padding:24px 32px;">
      <div style="color:#fff;font-size:22px;font-weight:900;">MazadTN</div>
      <div style="color:#93c5fd;font-size:12px;">Enchères en ligne — Tunisie</div>
    </div>
    <div style="padding:28px 32px;">
      <h2 style="color:#1e293b;font-size:20px;font-weight:800;margin:0 0 12px;">
        ⭐ Comment s'est passée votre expérience ?
      </h2>
      <p style="color:#475569;font-size:14px;line-height:1.7;margin:0 0 20px;">
        Bonjour <strong>${opts.buyerName || opts.buyerEmail}</strong>,<br><br>
        Vous avez remporté <strong>${opts.lotTitle}</strong> vendu par <strong>${opts.sellerName}</strong>.
        Votre avis aide la communauté MazadTN à choisir les meilleurs vendeurs !
      </p>

      <!-- Stars visual -->
      <div style="text-align:center;font-size:36px;letter-spacing:4px;margin-bottom:20px;">⭐⭐⭐⭐⭐</div>

      <!-- CTA -->
      <a href="${reviewUrl}"
         style="display:block;text-align:center;background:linear-gradient(135deg,#f59e0b,#d97706);color:#fff;text-decoration:none;font-weight:800;font-size:16px;padding:16px 24px;border-radius:12px;margin-bottom:24px;">
        Donner mon avis →
      </a>

      <!-- Lot card -->
      <div style="background:#f8fafc;border-radius:12px;padding:16px 20px;margin-bottom:20px;border-left:4px solid #0d4f7c;">
        <div style="font-size:12px;color:#64748b;font-weight:600;text-transform:uppercase;margin-bottom:4px;">Lot remporté</div>
        <div style="font-weight:700;color:#1e293b;font-size:15px;">${opts.lotTitle}</div>
        <div style="color:#64748b;font-size:13px;margin-top:4px;">Vendeur : ${opts.sellerName}</div>
      </div>

      <p style="color:#94a3b8;font-size:11px;text-align:center;margin:0;">
        Vous recevez cet email car vous avez effectué un achat sur MazadTN.<br>
        MazadTN 🇹🇳 — Zarzis, Tunisie
      </p>
    </div>
  </div>
</body>
</html>`;

    return this.send({
      to: opts.buyerEmail,
      subject: `⭐ Notez votre vendeur — ${opts.lotTitle} | MazadTN`,
      html,
    });
  }
}
