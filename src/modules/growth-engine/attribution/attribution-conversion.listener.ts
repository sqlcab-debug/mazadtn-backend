import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { GROWTH_EVENT_CHANNEL } from '../../../common/growth-events';
import type { GrowthDomainMessage } from '../../../common/growth-events';
import { AttributionService, ConversionStage } from './attribution.service';

/**
 * AttributionConversionListener — Phase 0.5.
 *
 * Traduit les événements Growth métier EXISTANTS en conversions d'attribution, SANS
 * modifier bids/payments/auth (découplé, EXTEND). Écoute le même canal que le wiring.
 * FAIL-OPEN + gated (recordConversion vérifie `growth.attribution.enabled`). Aucun appel
 * externe : les conversions sont écrites en shadow dans growth_tracking_events (ADR-003).
 */
@Injectable()
export class AttributionConversionListener {
  private readonly logger = new Logger('AttributionConversion');

  /** Mapping event Growth → étape de conversion. */
  private static readonly STAGE_MAP: Record<string, ConversionStage> = {
    'lot.viewed': 'lot_view',
    'user.registered': 'registration',
    'bid.placed': 'bid',
    // payment.created = adjudication (lot remporté → intention d'achat forte)
    'payment.created': 'win',
    'payment.completed': 'payment',
  };

  constructor(private readonly attribution: AttributionService) {}

  @OnEvent(GROWTH_EVENT_CHANNEL, { async: true })
  async handle(msg: GrowthDomainMessage): Promise<void> {
    try {
      const stage = AttributionConversionListener.STAGE_MAP[msg?.type];
      if (!stage) return;
      const p = (msg.payload ?? {}) as Record<string, any>;
      const userId =
        (p.userId as string) ??
        (p.bidderUserId as string) ??
        (p.winnerUserId as string) ??
        msg.userId ??
        null;
      const entityId =
        (p.lotId as string) ?? (p.paymentId as string) ?? (p.saleId as string) ?? null;
      const valueTnd =
        typeof p.amount === 'number'
          ? p.amount
          : typeof p.totalAmount === 'number'
            ? p.totalAmount
            : null;
      await this.attribution.recordConversion(stage, {
        visitorId: (p.visitorId as string) ?? null,
        userId,
        entityId,
        valueTnd,
      });
    } catch (e: any) {
      this.logger.warn(`conversion listener fail-open: ${e?.message}`);
    }
  }
}
