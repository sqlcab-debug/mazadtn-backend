import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { GrowthConfigService } from '../growth-foundations/config/growth-config.service';
import { TemporalGrowthDataService } from './temporal-growth-data.service';
import { TemporalDirtyRegistry } from './temporal-dirty.registry';
import { DEFAULT_DEBOUNCE_WINDOW_MS, DEFAULT_CAPTURE_INTERVAL_MS } from './temporal.constants';

/**
 * Scheduler d'historisation (§8/§26). Réutilise @nestjs/schedule. DEUX tâches :
 *  - capture périodique des ventes actives/à venir (gated scheduler) ;
 *  - flush debounce des lots « dirty » (gated eventDriven).
 * OFF par défaut (no-op immédiat). Ne lève jamais. N'agit que sur les tables temporelles.
 */
@Injectable()
export class TemporalCollectionCron {
  private readonly logger = new Logger('TemporalCron');
  constructor(
    private readonly config: GrowthConfigService,
    private readonly svc: TemporalGrowthDataService,
    private readonly dirty: TemporalDirtyRegistry,
  ) {}

  /** Capture périodique — toutes les 30 min. Mesure le drift (scheduledAt vs start). */
  @Cron('0 */30 * * * *')
  async periodicCapture(): Promise<void> {
    try {
      if (!(await this.config.isEnabled())) return;
      if (!(await this.config.isTemporalCollectionEnabled())) return;
      if (!(await this.config.isTemporalSchedulerEnabled())) return;
      const now = Date.now();
      const scheduledAt = Math.floor(now / DEFAULT_CAPTURE_INTERVAL_MS) * DEFAULT_CAPTURE_INTERVAL_MS;
      const res = await this.svc.captureActiveBatch(now, undefined, scheduledAt);
      if (res.captured) this.logger.log(`[Temporal] capture périodique : ${res.captured}/${res.lots} snapshot(s)`);
    } catch (e: any) { this.logger.warn(`periodicCapture échec: ${e?.message}`); }
  }

  /** Watchdog + flush debounce — toutes les 5 min. Le watchdog (COLLECTION_STOPPED) tourne
   *  dès que la collecte est activée ; le flush debounce est gated event-driven. */
  @Cron('0 */5 * * * *')
  async flushDirty(): Promise<void> {
    try {
      if (!(await this.config.isEnabled())) return;
      if (!(await this.config.isTemporalCollectionEnabled())) return;
      // Watchdog COLLECTION_STOPPED (§22) — indépendant d'event-driven, fail-open.
      await this.svc.evaluateWatchdog(Date.now()).catch(() => undefined);
      if (!(await this.config.isTemporalEventDrivenEnabled())) return;
      const now = Date.now();
      const due = this.dirty.dueForCapture(now, DEFAULT_DEBOUNCE_WINDOW_MS);
      let n = 0;
      for (const lotId of due) {
        try { await this.svc.captureLot(lotId, now, 'EVENT'); this.dirty.markCaptured(lotId, now); n++; }
        catch { /* fail-open par lot */ }
      }
      if (n) this.logger.log(`[Temporal] flush debounce : ${n} snapshot(s) event-driven`);
    } catch (e: any) { this.logger.warn(`flushDirty échec: ${e?.message}`); }
  }
}
