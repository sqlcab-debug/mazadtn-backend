import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CreatifyConfig } from './creatify.config';
import { CreatifyService } from './creatify.service';
import { CreatifyJobStatus, isTerminal } from './enums/creatify-status.enum';

/**
 * Fallback POLLING borné (§7) — ne dépend pas exclusivement du webhook.
 * - Ne tourne que si CREATIFY_ENABLED + credentials.
 * - Traite un lot BORNÉ de jobs par tick (pas de while(true), pas de polling frontend).
 * - Chaque job a un plafond de tentatives ; au-delà, il est marqué FAILED (timeout).
 */
@Injectable()
export class CreatifyPolling {
  private readonly logger = new Logger('CreatifyPolling');
  private static readonly BATCH = 10;
  private static readonly MAX_ATTEMPTS = 60; // ~2h à 1 tick/2min

  constructor(
    private readonly config: CreatifyConfig,
    private readonly service: CreatifyService,
  ) {}

  @Cron('0 */2 * * * *') // toutes les 2 minutes
  async tick(): Promise<void> {
    if (!this.config.enabled || !this.config.hasCredentials) return;

    let batch;
    try {
      batch = await this.service.findPollable(CreatifyPolling.BATCH);
    } catch (e) {
      this.logger.warn(`findPollable a échoué: ${(e as Error)?.message}`);
      return;
    }
    if (!batch.length) return;

    for (const job of batch) {
      try {
        const refreshed = await this.service.refresh(job.id);
        if (!isTerminal(refreshed.status)) {
          // Incrément + plafond (borne dure) via l'entité.
          refreshed.pollAttempts = (refreshed.pollAttempts || 0) + 1;
          if (refreshed.pollAttempts >= CreatifyPolling.MAX_ATTEMPTS) {
            refreshed.status = CreatifyJobStatus.FAILED;
            refreshed.failedReason = 'POLLING_MAX_ATTEMPTS: aucun état terminal reçu de Creatify.';
          }
          await this.service.saveRaw(refreshed);
        }
      } catch (e) {
        this.logger.warn(`Polling job ${job.id}: ${(e as Error)?.message}`);
      }
    }
  }
}
