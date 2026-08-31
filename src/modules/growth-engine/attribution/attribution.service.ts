import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { GrowthConfigService } from '../../growth-foundations/config/growth-config.service';
import { emitGrowth } from '../../../common/growth-events';
import { GrowthEventType } from '../../growth-foundations/growth.constants';
import { classifyChannel, ChannelClass } from './channel-classifier';
import {
  computeAttributionConfidence,
  ConfidenceResult,
} from './attribution-confidence';

/**
 * AttributionService — Phase 0.5 Data Foundation.
 *
 * Capture first-party des touchpoints UTM/referrer + sessions, identity stitching et
 * conversions. **Aucun appel externe.** Gated par `growth.attribution.enabled` /
 * `growth.identityStitching.enabled`. FAIL-OPEN : toute erreur analytique est avalée et
 * ne bloque JAMAIS un workflow métier (enchère, paiement, login).
 *
 * PRIVACY : aucune IP brute (seulement géo dérivée passée par l'appelant + hash UA
 * optionnel). Les conversions réutilisent `growth_tracking_events` (ADR-003), destination
 * `INTERNAL_ANALYTICS` (sans consentement ads requis).
 */

const cap = (s: string | undefined | null, n: number): string | null => {
  if (s == null) return null;
  const v = String(s).slice(0, n);
  return v.length ? v : null;
};

export interface TouchpointInput {
  visitorId: string;
  sessionId?: string | null;
  landingUrl?: string | null;
  referrer?: string | null;
  utm?: {
    source?: string | null;
    medium?: string | null;
    campaign?: string | null;
    content?: string | null;
    term?: string | null;
  } | null;
  gclid?: string | null;
  fbclid?: string | null;
  userAgentHash?: string | null;
  geo?: { code?: string | null; country?: string | null; city?: string | null } | null;
}

export type ConversionStage =
  | 'visit'
  | 'lot_view'
  | 'registration'
  | 'bid'
  | 'win'
  | 'payment'
  | 'commission';

@Injectable()
export class AttributionService {
  private readonly logger = new Logger('Attribution');

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly events: EventEmitter2,
  ) {}

  /**
   * Capture un touchpoint + met à jour la session. Idempotent :
   *  - first-touch : inséré une seule fois par visiteur (index unique partiel + ON CONFLICT).
   *  - last-touch  : remplacé à chaque capture (delete+insert).
   *  - session     : upsert (page_views incrémenté, last_seen_at rafraîchi).
   * Ne crée PAS un nouveau first-touch à chaque refresh (dédup).
   */
  async captureTouchpoint(input: TouchpointInput): Promise<void> {
    if (!input?.visitorId) return;
    if (!(await this.safeFlag(() => this.config.isAttributionEnabled()))) return;
    const visitorId = cap(input.visitorId, 64)!;
    const sessionId = cap(input.sessionId, 64);
    const landing = cap(input.landingUrl, 2048);
    const referrer = cap(input.referrer, 2048);
    const utm = input.utm || {};
    const channel: ChannelClass = classifyChannel({
      utm_source: utm.source,
      utm_medium: utm.medium,
      utm_campaign: utm.campaign,
      referrer,
      gclid: input.gclid,
      fbclid: input.fbclid,
    });

    try {
      // 1) Session upsert.
      if (sessionId) {
        await this.ds.query(
          `INSERT INTO mazadtn.growth_visitor_session
             (visitor_id, session_id, landing_url, referrer, country_code, country, city, user_agent_hash, page_views)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1)
           ON CONFLICT (visitor_id, session_id) DO UPDATE
             SET last_seen_at = NOW(),
                 page_views = mazadtn.growth_visitor_session.page_views + 1,
                 updated_at = NOW()`,
          [
            visitorId,
            sessionId,
            landing,
            referrer,
            cap(input.geo?.code, 4),
            cap(input.geo?.country, 120),
            cap(input.geo?.city, 160),
            cap(input.userAgentHash, 128),
          ],
        );
      }

      // 2) First-touch (une seule fois par visiteur).
      await this.ds.query(
        `INSERT INTO mazadtn.growth_attribution_touch
           (visitor_id, session_id, touch_type, utm_source, utm_medium, utm_campaign, utm_content, utm_term,
            channel_class, landing_url, referrer, gclid, fbclid)
         VALUES ($1,$2,'first',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (visitor_id) WHERE touch_type = 'first' DO NOTHING`,
        [
          visitorId,
          sessionId,
          cap(utm.source, 200),
          cap(utm.medium, 200),
          cap(utm.campaign, 200),
          cap(utm.content, 200),
          cap(utm.term, 200),
          channel,
          landing,
          referrer,
          cap(input.gclid, 255),
          cap(input.fbclid, 255),
        ],
      );

      // 3) Last-touch (remplacé à chaque capture).
      await this.ds.query(
        `DELETE FROM mazadtn.growth_attribution_touch WHERE visitor_id = $1 AND touch_type = 'last'`,
        [visitorId],
      );
      await this.ds.query(
        `INSERT INTO mazadtn.growth_attribution_touch
           (visitor_id, session_id, touch_type, utm_source, utm_medium, utm_campaign, utm_content, utm_term,
            channel_class, landing_url, referrer, gclid, fbclid)
         VALUES ($1,$2,'last',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          visitorId,
          sessionId,
          cap(utm.source, 200),
          cap(utm.medium, 200),
          cap(utm.campaign, 200),
          cap(utm.content, 200),
          cap(utm.term, 200),
          channel,
          landing,
          referrer,
          cap(input.gclid, 255),
          cap(input.fbclid, 255),
        ],
      );

      emitGrowth(
        this.events,
        GrowthEventType.ATTRIBUTION_TOUCH_CAPTURED,
        { visitorId, channel },
        null,
      );
    } catch (e: any) {
      this.logger.warn(`captureTouchpoint fail-open: ${e?.message}`);
    }
  }

  /**
   * Lie un visiteur anonyme à un utilisateur authentifié (identity stitching).
   * Gated `growth.identityStitching.enabled`. Consent-gated : `consent_basis` reflète la
   * base (functional par défaut ; analytics/ads si l'appelant l'a vérifié). Idempotent.
   * Ne touche AUCUNE donnée transactionnelle. FAIL-OPEN.
   */
  async linkIdentity(
    visitorId: string,
    userId: string,
    linkSource: 'REGISTER' | 'LOGIN' | 'VERIFY' = 'LOGIN',
    consentBasis: 'functional' | 'analytics' | 'ads' = 'functional',
  ): Promise<void> {
    if (!visitorId || !userId) return;
    if (!(await this.safeFlag(() => this.config.isIdentityStitchingEnabled())))
      return;
    try {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_identity_link (visitor_id, user_id, link_source, consent_basis)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (visitor_id, user_id) DO NOTHING`,
        [cap(visitorId, 64), userId, linkSource, consentBasis],
      );
      emitGrowth(
        this.events,
        GrowthEventType.IDENTITY_LINKED,
        { visitorId: cap(visitorId, 64), linkSource, consentBasis },
        userId,
      );
    } catch (e: any) {
      this.logger.warn(`linkIdentity fail-open: ${e?.message}`);
    }
  }

  /** Révoque les liens d'identité d'un utilisateur (retrait consentement). Données transactionnelles NON touchées. */
  async revokeIdentity(userId: string): Promise<void> {
    if (!userId) return;
    try {
      await this.ds.query(
        `UPDATE mazadtn.growth_identity_link SET revoked_at = NOW()
         WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId],
      );
    } catch (e: any) {
      this.logger.warn(`revokeIdentity fail-open: ${e?.message}`);
    }
  }

  /**
   * Enregistre une conversion dans `growth_tracking_events` (ADR-003 : réutilisation,
   * destination INTERNAL_ANALYTICS, shadow). FAIL-OPEN — n'altère jamais l'état métier.
   */
  async recordConversion(
    stage: ConversionStage,
    ctx: {
      visitorId?: string | null;
      userId?: string | null;
      entityId?: string | null;
      valueTnd?: number | null;
    },
  ): Promise<void> {
    if (!(await this.safeFlag(() => this.config.isAttributionEnabled()))) return;
    try {
      const payload = {
        stage,
        visitorId: cap(ctx.visitorId, 64),
        entityId: ctx.entityId ?? null,
        valueTnd: ctx.valueTnd ?? null,
      };
      await this.ds.query(
        `INSERT INTO mazadtn.growth_tracking_events
           (event_type, user_id, destination, payload, consent_ok, shadow, status)
         VALUES ($1,$2,'INTERNAL_ANALYTICS',$3::jsonb,true,true,'SHADOW')`,
        [`conversion.${stage}`, ctx.userId ?? null, JSON.stringify(payload)],
      );
    } catch (e: any) {
      this.logger.warn(`recordConversion fail-open: ${e?.message}`);
    }
  }

  /** First / last touch + canal + confidence pour un visiteur (service interne réutilisable). */
  async getAttribution(
    visitorId: string,
  ): Promise<{
    firstTouch: Record<string, any> | null;
    lastTouch: Record<string, any> | null;
    channel: ChannelClass;
    confidence: ConfidenceResult;
    isAttributable: boolean;
  }> {
    let first: any = null;
    let last: any = null;
    let hasIdentity = false;
    try {
      const rows = await this.ds.query(
        `SELECT touch_type, utm_source, utm_medium, utm_campaign, utm_content, utm_term,
                channel_class, referrer, campaign_id, creative_id, captured_at
         FROM mazadtn.growth_attribution_touch
         WHERE visitor_id = $1 AND touch_type IN ('first','last')`,
        [cap(visitorId, 64)],
      );
      for (const r of rows) {
        if (r.touch_type === 'first') first = r;
        if (r.touch_type === 'last') last = r;
      }
      const link = await this.ds.query(
        `SELECT 1 FROM mazadtn.growth_identity_link
         WHERE visitor_id = $1 AND revoked_at IS NULL LIMIT 1`,
        [cap(visitorId, 64)],
      );
      hasIdentity = Array.isArray(link) && link.length > 0;
    } catch (e: any) {
      this.logger.warn(`getAttribution fail-open: ${e?.message}`);
    }

    const ref = last || first;
    const channel: ChannelClass = (ref?.channel_class as ChannelClass) || 'UNKNOWN';
    const touchAgeHours = ref?.captured_at
      ? Math.max(0, (Date.now() - new Date(ref.captured_at).getTime()) / 3_600_000)
      : null;
    const confidence = computeAttributionConfidence({
      hasVisitorId: !!visitorId,
      hasSessionId: false,
      hasUtm: !!(ref?.utm_source || ref?.utm_medium || ref?.utm_campaign),
      hasReferrer: !!ref?.referrer,
      hasIdentityLink: hasIdentity,
      touchAgeHours,
      coherentWithConversion: true,
    });

    return {
      firstTouch: first,
      lastTouch: last,
      channel,
      confidence,
      isAttributable: confidence.isAttributable,
    };
  }

  private async safeFlag(fn: () => Promise<boolean>): Promise<boolean> {
    try {
      return await fn();
    } catch {
      return false;
    }
  }
}
