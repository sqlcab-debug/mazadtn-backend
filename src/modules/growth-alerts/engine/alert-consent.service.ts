import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ConsentService, ConsentChannel } from '../../growth-engine/consent/consent.service';
import { AlertChannel } from '../growth-alerts.constants';

export interface ConsentDecision {
  allowed: boolean;
  reason: string | null;
}

/**
 * AlertConsentService — porte de consentement des alertes (Phase 8).
 * Vérifie, POUR LE CANAL considéré : opt-in de consentement (RGPD, ConsentService)
 * + préférence de canal utilisateur (growth_alert_channels, opt par défaut = true).
 * SHADOW : la décision est calculée et journalisée, jamais d'envoi.
 */
@Injectable()
export class AlertConsentService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly consent: ConsentService,
  ) {}

  private static toConsentChannel(ch: AlertChannel): ConsentChannel {
    switch (ch) {
      case AlertChannel.EMAIL:
        return 'email';
      case AlertChannel.SMS:
        return 'sms';
      case AlertChannel.WHATSAPP:
        return 'whatsapp';
      case AlertChannel.PUSH:
        return 'push';
    }
  }

  /** Le canal utilisateur est-il activé (préférence explicite) ? défaut = true. */
  private async channelEnabled(userId: string, channel: AlertChannel): Promise<boolean> {
    try {
      const rows = await this.ds.query(
        `SELECT enabled FROM mazadtn.growth_alert_channels WHERE user_id=$1 AND channel=$2`,
        [userId, channel],
      );
      if (rows?.length) return !!rows[0].enabled;
    } catch {
      /* défaut */
    }
    return true; // pas de préférence = canal autorisé (le consentement RGPD reste requis)
  }

  /**
   * Décision de consentement pour (user, canal).
   * allowed = opt-in RGPD du canal ET préférence de canal non désactivée.
   */
  async check(userId: string, channel: AlertChannel): Promise<ConsentDecision> {
    if (!userId) return { allowed: false, reason: 'no_user' };
    const consentChannel = AlertConsentService.toConsentChannel(channel);
    let optIn = false;
    try {
      optIn = await this.consent.hasConsent(userId, consentChannel);
    } catch {
      optIn = false;
    }
    if (!optIn) return { allowed: false, reason: `no_consent_${channel}` };
    const chOn = await this.channelEnabled(userId, channel);
    if (!chOn) return { allowed: false, reason: `channel_disabled_${channel}` };
    return { allowed: true, reason: null };
  }
}
