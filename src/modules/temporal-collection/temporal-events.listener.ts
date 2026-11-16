import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { GrowthConfigService } from '../growth-foundations/config/growth-config.service';
import { TemporalDirtyRegistry } from './temporal-dirty.registry';

/**
 * Listener event-driven (§9) : marque un lot « dirty » après un événement significatif.
 * NE crée PAS un snapshot par pageview — le cron capture au plus une fois par fenêtre de
 * debounce (§10). Gated OFF par défaut. Ne lève jamais. Aucune PII (n'utilise que lotId).
 */
@Injectable()
export class TemporalEventsListener {
  private readonly logger = new Logger('TemporalEvents');
  constructor(
    private readonly config: GrowthConfigService,
    private readonly dirty: TemporalDirtyRegistry,
  ) {}

  private async mark(lotId?: string | null) {
    if (!lotId) return;
    try {
      if (!(await this.config.isTemporalCollectionEnabled())) return;
      if (!(await this.config.isTemporalEventDrivenEnabled())) return;
      this.dirty.markDirty(String(lotId), Date.now());
    } catch (e: any) { this.logger.warn(`mark dirty échec: ${e?.message}`); }
  }

  @OnEvent('growth.domain-event', { async: true })
  async onGrowth(payload: any): Promise<void> {
    const type = payload?.type || payload?.name;
    const lotId = payload?.data?.lotId || payload?.lotId || payload?.entityId;
    if (['lot.viewed', 'lot.favorited', 'lot.unfavorited', 'bid.placed', 'sale_registration.created'].includes(type)) {
      await this.mark(lotId);
    }
  }
}
