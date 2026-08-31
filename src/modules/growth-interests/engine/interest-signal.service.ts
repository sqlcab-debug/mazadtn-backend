import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { GrowthDomainMessage } from '../../../common/growth-events';
import { InterestDimension, USER_BEARING_EVENTS, priceBand } from '../growth-interests.constants';
import { WeightsService } from '../weights.service';

export interface InterestSignal {
  dimension: InterestDimension;
  key: string;
  source: string;
  weight: number;
  confidence: number;
}

export interface SignalExtraction {
  userId: string | null;
  occurredAt: Date;
  signals: InterestSignal[];
}

/** Confiance par dimension (certitude du signal). Configurable via poids si besoin. */
const DIMENSION_CONFIDENCE: Partial<Record<InterestDimension, number>> = {
  [InterestDimension.CATEGORY]: 1.0,
  [InterestDimension.SELLER]: 1.0,
  [InterestDimension.REGION]: 1.0,
  [InterestDimension.CITY]: 1.0,
  [InterestDimension.SALE_TYPE]: 0.9,
  [InterestDimension.PRICE_BAND]: 0.8,
  [InterestDimension.BEHAVIOR]: 1.0,
};

/**
 * InterestSignalService — dérive des signaux d'intérêt à partir d'un événement G1.0.
 * Lecture seule du métier (contexte de lot). Aucun signal si l'événement ne porte pas
 * d'utilisateur. Ne lève jamais (contexte en try/catch).
 */
@Injectable()
export class InterestSignalService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly weights: WeightsService,
  ) {}

  private targetUser(msg: GrowthDomainMessage): string | null {
    const p = msg.payload ?? {};
    switch (msg.type) {
      case 'bid.placed': return (p.bidderUserId as string) ?? null;
      case 'bid.outbid': return (p.previousBidderUserId as string) ?? null;
      case 'payment.created':
      case 'payment.completed': return (p.winnerUserId as string) ?? null;
      case 'user.registered':
      case 'user.email_verified':
      case 'user_alert.matched': return (p.userId as string) ?? msg.userId ?? null;
      // Phase 0.5 — vues/favoris : porteur = userId de l'événement.
      case 'lot.viewed':
      case 'lot.favorited':
      case 'lot.unfavorited': return (p.userId as string) ?? msg.userId ?? null;
      default: return null;
    }
  }

  private behaviorKey(type: string): string | null {
    switch (type) {
      case 'bid.placed': return 'bids';
      case 'bid.outbid': return 'outbids';
      case 'payment.created': return 'won';
      case 'payment.completed': return 'payments';
      case 'user_alert.matched': return 'alerts_triggered';
      case 'user.registered':
      case 'user.email_verified': return 'recency';
      // Phase 0.5 — signaux d'intention
      case 'lot.viewed': return 'views';
      case 'lot.favorited': return 'favorites';
      case 'lot.unfavorited': return 'unfavorites';
      default: return null;
    }
  }

  async extract(msg: GrowthDomainMessage): Promise<SignalExtraction> {
    const occurredAt = new Date();
    const userId = USER_BEARING_EVENTS.has(msg.type) ? this.targetUser(msg) : null;
    if (!userId) return { userId: null, occurredAt, signals: [] };

    const weight = await this.weights.signalWeight(msg.type);
    const signals: InterestSignal[] = [];
    const conf = (d: InterestDimension) => DIMENSION_CONFIDENCE[d] ?? 1;
    const push = (dimension: InterestDimension, key: string | null | undefined) => {
      if (key == null || key === '') return;
      signals.push({ dimension, key: String(key), source: msg.type, weight, confidence: conf(dimension) });
    };

    // Signal comportemental (toujours si utilisateur).
    push(InterestDimension.BEHAVIOR, this.behaviorKey(msg.type));

    // Signaux « catalogue » si l'événement référence un lot.
    const lotId = (msg.payload?.lotId as string) ?? null;
    if (lotId) {
      const ctx = await this.lotContext(lotId);
      if (ctx) {
        push(InterestDimension.CATEGORY, ctx.category_id);
        push(InterestDimension.SELLER, ctx.seller_id);
        push(InterestDimension.REGION, ctx.location_governorate);
        push(InterestDimension.CITY, ctx.location_city);
        push(InterestDimension.SALE_TYPE, ctx.sale_type);
        const price = ctx.current_price ?? ctx.starting_price;
        push(InterestDimension.PRICE_BAND, priceBand(price != null ? Number(price) : null));
      }
    }

    return { userId, occurredAt, signals };
  }

  private async lotContext(lotId: string): Promise<any | null> {
    try {
      const rows = await this.ds.query(
        `SELECT l.category_id, l.seller_id, l.location_city, l.location_governorate,
                l.current_price, l.starting_price, s.sale_type
         FROM mazadtn.lots l
         LEFT JOIN mazadtn.sales s ON s.id = l.sale_id
         WHERE l.id = $1 LIMIT 1`,
        [lotId],
      );
      return rows?.[0] ?? null;
    } catch {
      return null;
    }
  }
}
