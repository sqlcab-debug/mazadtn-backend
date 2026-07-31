import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import * as crypto from 'crypto';
import { GrowthConfigService } from '../../growth-foundations/config/growth-config.service';

export type ConsentChannel = 'email' | 'sms' | 'whatsapp' | 'push' | 'profiling' | 'ads';
const CHANNELS: ConsentChannel[] = ['email', 'sms', 'whatsapp', 'push', 'profiling', 'ads'];

/**
 * ConsentService — socle de consentement marketing RGPD.
 * Consentement séparé par canal, historique immuable, révocation possible,
 * aucune IP brute / aucun email en clair (hachés). Gated `growth.consent.enabled`.
 */
@Injectable()
export class ConsentService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
  ) {}

  private hash(v?: string | null): string | null {
    if (!v) return null;
    return crypto.createHash('sha256').update(String(v)).digest('hex');
  }

  /** Consentement effectif d'un utilisateur (défaut : tout false = pas de consentement). */
  async getForUser(userId: string): Promise<Record<string, boolean> & { version: string | null }> {
    const rows = await this.ds.query(
      `SELECT * FROM mazadtn.growth_marketing_consents WHERE user_id=$1`,
      [userId],
    );
    const r = rows?.[0];
    return {
      email: !!r?.email_opt_in,
      sms: !!r?.sms_opt_in,
      whatsapp: !!r?.whatsapp_opt_in,
      push: !!r?.push_opt_in,
      profiling: !!r?.profiling_opt_in,
      ads: !!r?.ads_opt_in,
      version: r?.consent_version ?? null,
    };
  }

  /** true si l'utilisateur a explicitement opt-in sur ce canal. */
  async hasConsent(userId: string, channel: ConsentChannel): Promise<boolean> {
    if (!userId) return false;
    const c = await this.getForUser(userId);
    return !!c[channel];
  }

  /**
   * Met à jour le consentement (upsert) + historique immuable. Gated.
   */
  async setForUser(
    userId: string,
    patch: Partial<Record<ConsentChannel, boolean>>,
    ctx: { source?: string; version?: string; ip?: string | null; ua?: string | null },
  ): Promise<Record<string, boolean>> {
    if (!(await this.config.isConsentEnabled())) {
      throw new BadRequestException('Consentement Growth désactivé.');
    }
    const cols: Record<ConsentChannel, string> = {
      email: 'email_opt_in', sms: 'sms_opt_in', whatsapp: 'whatsapp_opt_in',
      push: 'push_opt_in', profiling: 'profiling_opt_in', ads: 'ads_opt_in',
    };
    const ipHash = this.hash(ctx.ip);
    const uaHash = this.hash(ctx.ua);
    const version = ctx.version ?? '1.0';
    const source = ctx.source ?? 'user';

    // Upsert de la table courante
    const current = await this.getForUser(userId);
    const next = { ...current, ...patch };
    const anyOptIn = CHANNELS.some((c) => next[c]);
    await this.ds.query(
      `INSERT INTO mazadtn.growth_marketing_consents
         (user_id, email_opt_in, sms_opt_in, whatsapp_opt_in, push_opt_in, profiling_opt_in, ads_opt_in,
          consent_source, consent_version, accepted_at, revoked_at, ip_hash, user_agent_hash, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, CASE WHEN $10 THEN NOW() ELSE NULL END, CASE WHEN $10 THEN NULL ELSE NOW() END, $11,$12, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         email_opt_in=$2, sms_opt_in=$3, whatsapp_opt_in=$4, push_opt_in=$5, profiling_opt_in=$6, ads_opt_in=$7,
         consent_source=$8, consent_version=$9, ip_hash=$11, user_agent_hash=$12, updated_at=NOW(),
         accepted_at=CASE WHEN $10 THEN COALESCE(mazadtn.growth_marketing_consents.accepted_at, NOW()) ELSE mazadtn.growth_marketing_consents.accepted_at END,
         revoked_at=CASE WHEN $10 THEN NULL ELSE NOW() END`,
      [userId, next.email, next.sms, next.whatsapp, next.push, next.profiling, next.ads, source, version, anyOptIn, ipHash, uaHash],
    );

    // Historique immuable (une ligne par changement de canal)
    for (const ch of CHANNELS) {
      if (patch[ch] !== undefined && patch[ch] !== current[ch]) {
        await this.ds.query(
          `INSERT INTO mazadtn.growth_consent_history (user_id, channel, opt_in, source, version, ip_hash, ua_hash)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [userId, ch, patch[ch], source, version, ipHash, uaHash],
        );
      }
    }
    return await this.getForUser(userId) as any;
  }

  history(userId: string) {
    return this.ds.query(
      `SELECT channel, opt_in, source, version, created_at
       FROM mazadtn.growth_consent_history WHERE user_id=$1 ORDER BY created_at DESC LIMIT 200`,
      [userId],
    );
  }

  /** Agrégat admin (comptes opt-in par canal) — jamais de PII. */
  async adminSummary(): Promise<Record<string, number>> {
    const rows = await this.ds.query(
      `SELECT
         COUNT(*) FILTER (WHERE email_opt_in) AS email,
         COUNT(*) FILTER (WHERE sms_opt_in) AS sms,
         COUNT(*) FILTER (WHERE whatsapp_opt_in) AS whatsapp,
         COUNT(*) FILTER (WHERE push_opt_in) AS push,
         COUNT(*) FILTER (WHERE ads_opt_in) AS ads,
         COUNT(*) AS total
       FROM mazadtn.growth_marketing_consents`,
    );
    const r = rows?.[0] ?? {};
    return {
      email: Number(r.email ?? 0), sms: Number(r.sms ?? 0), whatsapp: Number(r.whatsapp ?? 0),
      push: Number(r.push ?? 0), ads: Number(r.ads ?? 0), total: Number(r.total ?? 0),
    };
  }
}
