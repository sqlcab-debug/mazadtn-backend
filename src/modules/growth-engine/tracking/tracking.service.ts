import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GrowthConfigService } from '../../growth-foundations/config/growth-config.service';
import { ConsentService } from '../consent/consent.service';

/**
 * TrackingService — SQUELETTE de tracking server-side.
 * **Aucun appel externe réel.** Enregistre l'événement (shadow) après validation.
 * Le tracking marketing (META/BREVO/GA4) exige le consentement `ads` de l'utilisateur ;
 * `INTERNAL_ANALYTICS` fonctionne sans PII/consentement. Gated `growth.tracking.enabled`.
 */
@Injectable()
export class TrackingService implements OnModuleInit {
  private readonly logger = new Logger('Tracking');

  private readonly DESTINATIONS: Array<{ key: string; label: string; kind: string; requires_consent: boolean }> = [
    { key: 'META_PIXEL', label: 'Meta Pixel', kind: 'ads', requires_consent: true },
    { key: 'META_CAPI', label: 'Meta Conversions API', kind: 'ads', requires_consent: true },
    { key: 'GA4', label: 'Google Analytics 4', kind: 'analytics', requires_consent: true },
    { key: 'BREVO', label: 'Brevo', kind: 'crm', requires_consent: true },
    { key: 'INTERNAL_ANALYTICS', label: 'Analytics interne', kind: 'internal', requires_consent: false },
  ];

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly consent: ConsentService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      for (const d of this.DESTINATIONS) {
        await this.ds.query(
          `INSERT INTO mazadtn.growth_tracking_destinations (key, label, kind, requires_consent, is_enabled)
           VALUES ($1,$2,$3,$4,false)
           ON CONFLICT (key) DO UPDATE SET label=EXCLUDED.label, kind=EXCLUDED.kind`,
          [d.key, d.label, d.kind, d.requires_consent],
        );
      }
    } catch (e: any) {
      this.logger.warn(`seed destinations échoué: ${e?.message}`);
    }
  }

  /**
   * Enregistre un événement de tracking (SHADOW, aucun appel externe).
   * Retourne le statut : SHADOW (ok), BLOCKED_CONSENT, DISABLED.
   */
  async track(input: {
    eventType: string;
    destination: string;
    userId?: string | null;
    payload?: Record<string, unknown>;
  }): Promise<{ status: string; shadow: boolean }> {
    if (!(await this.config.isTrackingEnabled())) {
      return { status: 'DISABLED', shadow: true };
    }
    const dest = this.DESTINATIONS.find((d) => d.key === input.destination) ?? null;
    if (!dest) return { status: 'UNKNOWN_DESTINATION', shadow: true };

    let consentOk = !dest.requires_consent;
    if (dest.requires_consent && input.userId) {
      consentOk = await this.consent.hasConsent(input.userId, 'ads');
    }

    let status = 'SHADOW';
    if (dest.requires_consent && !consentOk) status = 'BLOCKED_CONSENT';

    // Toujours SHADOW en G0.3 : jamais d'appel externe (externalCalls ignoré ici).
    await this.ds.query(
      `INSERT INTO mazadtn.growth_tracking_events (event_type, user_id, destination, payload, consent_ok, shadow, status)
       VALUES ($1,$2,$3,$4,$5,true,$6)`,
      [input.eventType, input.userId ?? null, input.destination, JSON.stringify(this.sanitize(input.payload)), consentOk, status],
    );
    return { status, shadow: true };
  }

  /** Retire tout champ potentiellement PII du payload de tracking. */
  private sanitize(payload?: Record<string, unknown>): Record<string, unknown> {
    if (!payload) return {};
    const banned = new Set(['email', 'phone', 'password', 'name', 'firstName', 'lastName', 'ip']);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(payload)) if (!banned.has(k)) out[k] = v;
    return out;
  }

  listEvents(limit = 100) {
    return this.ds.query(
      `SELECT event_type, destination, consent_ok, status, created_at
       FROM mazadtn.growth_tracking_events ORDER BY created_at DESC LIMIT $1`,
      [Math.min(limit, 500)],
    );
  }

  async health() {
    const dests = await this.ds.query(`SELECT key, label, kind, requires_consent, is_enabled FROM mazadtn.growth_tracking_destinations ORDER BY key`);
    const counts = await this.ds.query(
      `SELECT status, COUNT(*) AS n FROM mazadtn.growth_tracking_events GROUP BY status`,
    );
    return { enabled: await this.config.isTrackingEnabled(), destinations: dests, counts };
  }
}
