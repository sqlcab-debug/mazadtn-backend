import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import { LeadImportService } from './lead-import.service';

const GRAPH_VERSION = process.env.FB_GRAPH_VERSION || 'v19.0';

/**
 * Webhook Facebook Lead Ads (temps réel) — reçoit un événement `leadgen`,
 * récupère le détail du lead via la Graph API, et le transforme en compte via
 * LeadImportService (mêmes garde-fous : dé-doublonnage, compte provisionné, invitation).
 *
 * GARDE-FOUS :
 *  - Gaté par `FB_LEADGEN_WEBHOOK_ENABLED` (défaut OFF).
 *  - Signature `X-Hub-Signature-256` VÉRIFIÉE (HMAC-SHA256 avec FACEBOOK_APP_SECRET) → rejette les appels usurpés.
 *  - Nécessite AUSSI `LEAD_IMPORT_ENABLED=true` (le moteur d'import) pour créer réellement.
 *  - Dépend de la validation Meta `leads_retrieval` + d'un FB_PAGE_ACCESS_TOKEN valide.
 */
@Injectable()
export class FacebookLeadService {
  private readonly logger = new Logger(FacebookLeadService.name);

  constructor(private readonly leadImport: LeadImportService) {}

  webhookEnabled(): boolean {
    return (
      String(process.env.FB_LEADGEN_WEBHOOK_ENABLED || '')
        .trim()
        .toLowerCase() === 'true'
    );
  }

  verifyToken(): string {
    return String(process.env.FB_WEBHOOK_VERIFY_TOKEN || '');
  }

  private appSecret(): string {
    return String(process.env.FACEBOOK_APP_SECRET || '');
  }

  private pageToken(): string {
    return String(process.env.FB_PAGE_ACCESS_TOKEN || '');
  }

  /** Handshake de vérification GET (?hub.mode/hub.verify_token/hub.challenge). */
  handleVerification(query: any): string | null {
    const mode = query?.['hub.mode'];
    const token = query?.['hub.verify_token'];
    const challenge = query?.['hub.challenge'];
    const expected = this.verifyToken();
    if (mode === 'subscribe' && expected && token === expected) {
      return String(challenge ?? '');
    }
    return null;
  }

  /** Vérifie la signature HMAC-SHA256 du corps brut. */
  verifySignature(rawBody: Buffer | undefined, header: string | undefined): boolean {
    const secret = this.appSecret();
    if (!secret || !rawBody || !header) return false;
    const expected =
      'sha256=' +
      crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    try {
      const a = Buffer.from(header);
      const b = Buffer.from(expected);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch {
      return false;
    }
  }

  /** Récupère le détail d'un lead via la Graph API. */
  private async fetchLead(
    leadgenId: string,
  ): Promise<{ fullName: string; email: string; phone: string } | null> {
    const token = this.pageToken();
    if (!token) {
      this.logger.warn('FB_PAGE_ACCESS_TOKEN absent — impossible de récupérer le lead.');
      return null;
    }
    const url = `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(
      leadgenId,
    )}?fields=field_data,created_time&access_token=${encodeURIComponent(token)}`;
    try {
      const res = await fetch(url);
      if (!res.ok) {
        this.logger.warn(`Graph API ${res.status} pour lead ${leadgenId}`);
        return null;
      }
      const data: any = await res.json();
      const fields: Array<{ name: string; values: string[] }> =
        data?.field_data || [];
      const get = (...names: string[]) => {
        const f = fields.find((x) =>
          names.some((n) => String(x.name || '').toLowerCase().includes(n)),
        );
        return f?.values?.[0] || '';
      };
      const email = get('email');
      if (!email) return null;
      return {
        fullName: get('full_name', 'name') || '',
        email,
        phone: get('phone_number', 'phone') || '',
      };
    } catch (e: any) {
      this.logger.error(`fetchLead ${leadgenId} échoué: ${e?.message}`);
      return null;
    }
  }

  /**
   * Traite le payload webhook `leadgen` : pour chaque lead, récupère le détail
   * et le transforme en compte (via LeadImportService, non dryRun, invitation).
   * Idempotent : le dé-doublonnage par e-mail rend les renvois Facebook sûrs.
   */
  async processWebhook(payload: any): Promise<{ processed: number }> {
    let processed = 0;
    const entries: any[] = Array.isArray(payload?.entry) ? payload.entry : [];
    for (const entry of entries) {
      const changes: any[] = Array.isArray(entry?.changes) ? entry.changes : [];
      for (const ch of changes) {
        if (ch?.field !== 'leadgen') continue;
        const leadgenId = ch?.value?.leadgen_id;
        if (!leadgenId) continue;
        const lead = await this.fetchLead(String(leadgenId));
        if (!lead) continue;
        try {
          await this.leadImport.importLeads(
            {
              leads: [lead],
              dryRun: false,
              sendInvites: true,
              source: 'facebook_leadgen',
            },
            { email: 'facebook-webhook' },
          );
          processed++;
        } catch (e: any) {
          this.logger.error(
            `import lead FB ${leadgenId} échoué: ${e?.message}`,
          );
        }
      }
    }
    return { processed };
  }
}
