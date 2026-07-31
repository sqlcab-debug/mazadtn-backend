import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppSetting } from '../settings/entities/app-setting.entity';

@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);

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

  /** Envoie un SMS via Twilio (REST API sans dépendance npm) */
  private async sendViaTwilio(
    cfg: Record<string, string>,
    to: string,
    message: string,
  ): Promise<{ success: boolean; error?: string }> {
    const accountSid = cfg['sms.twilio_account_sid'];
    const authToken  = cfg['sms.twilio_auth_token'];
    const from       = cfg['sms.twilio_from_number'];

    if (!accountSid || !authToken || !from) {
      return { success: false, error: 'Twilio non configuré (SID, token ou numéro manquant)' };
    }

    const url = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;
    const body = new URLSearchParams({ To: to, From: from, Body: message });
    const credentials = Buffer.from(`${accountSid}:${authToken}`).toString('base64');

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Basic ${credentials}`,
        },
        body: body.toString(),
      });

      const data = await res.json() as any;
      if (!res.ok) {
        return { success: false, error: data?.message || `Erreur Twilio ${res.status}` };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  /**
   * Envoie un SMS via un provider HTTP générique (GET ou POST).
   * Paramètres configurables dans l'interface d'administration.
   * Les placeholders {{to}} et {{message}} sont remplacés dans l'URL et les paramètres.
   */
  private async sendViaHttp(
    cfg: Record<string, string>,
    to: string,
    message: string,
  ): Promise<{ success: boolean; error?: string }> {
    const baseUrl  = cfg['sms.http_url'];
    const method   = (cfg['sms.http_method'] || 'GET').toUpperCase();
    const extraRaw = cfg['sms.http_params'] || '{}'; // JSON string de paramètres additionnels

    if (!baseUrl) {
      return { success: false, error: 'URL du provider HTTP non configurée' };
    }

    // Remplacement des placeholders
    const replace = (s: string) =>
      s.replace(/\{\{to\}\}/gi, encodeURIComponent(to))
       .replace(/\{\{message\}\}/gi, encodeURIComponent(message))
       .replace(/\{\{to_raw\}\}/gi, to)
       .replace(/\{\{message_raw\}\}/gi, message);

    let extraParams: Record<string, string> = {};
    try { extraParams = JSON.parse(extraRaw); } catch {}

    // Remplace les placeholders dans les valeurs des paramètres extra
    const resolvedExtra: Record<string, string> = {};
    for (const [k, v] of Object.entries(extraParams)) {
      resolvedExtra[k] = replace(String(v));
    }

    try {
      let fetchUrl = replace(baseUrl);
      let fetchOptions: RequestInit = { method };

      if (method === 'GET') {
        // Ajoute les paramètres supplémentaires à l'URL
        const qs = new URLSearchParams(resolvedExtra).toString();
        if (qs) fetchUrl += (fetchUrl.includes('?') ? '&' : '?') + qs;
        fetchOptions.headers = { Accept: 'application/json' };
      } else {
        // POST : envoi en JSON
        fetchOptions.headers = { 'Content-Type': 'application/json' };
        fetchOptions.body = JSON.stringify(resolvedExtra);
      }

      const res = await fetch(fetchUrl, fetchOptions);
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        return { success: false, error: `Erreur provider HTTP ${res.status}: ${text.slice(0, 200)}` };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  /** Point d'entrée principal : envoie un SMS selon la config */
  async send(to: string, message: string): Promise<{ success: boolean; error?: string }> {
    const cfg = await this.getConfig();

    if (cfg['sms.enabled'] !== 'true') {
      this.logger.warn('SMS désactivé — envoi ignoré');
      return { success: false, error: 'SMS désactivé dans la configuration' };
    }

    const provider = cfg['sms.provider'] || 'twilio';

    let result: { success: boolean; error?: string };
    if (provider === 'twilio') {
      result = await this.sendViaTwilio(cfg, to, message);
    } else {
      result = await this.sendViaHttp(cfg, to, message);
    }

    if (result.success) {
      this.logger.log(`SMS envoyé [${provider}] vers ${to}`);
    } else {
      this.logger.error(`Échec envoi SMS [${provider}] vers ${to}: ${result.error}`);
    }

    return result;
  }

  /** Retourne la config SMS actuelle (sans les credentials sensibles en clair pour le test) */
  async getStatus(): Promise<{
    enabled: boolean;
    provider: string;
    senderName: string;
    twilioConfigured: boolean;
    httpConfigured: boolean;
  }> {
    const cfg = await this.getConfig();
    return {
      enabled:          cfg['sms.enabled'] === 'true',
      provider:         cfg['sms.provider'] || 'twilio',
      senderName:       cfg['sms.sender_name'] || 'MazadTN',
      twilioConfigured: !!(cfg['sms.twilio_account_sid'] && cfg['sms.twilio_auth_token'] && cfg['sms.twilio_from_number']),
      httpConfigured:   !!(cfg['sms.http_url']),
    };
  }
}
