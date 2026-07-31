import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GrowthConfigService } from '../growth-foundations/config/growth-config.service';
import { InterestDecayService } from './engine/interest-decay.service';
import { WeightsService } from './weights.service';
import { PROFILE_STALE_DAYS } from './growth-interests.constants';

/**
 * InterestsCron — décroissance automatique (Phase 5). Balaie quotidiennement les scores
 * et applique la décroissance temporelle pour qu'AUCUN profil ne reste figé.
 *
 * GATE : `growth.enabled` ET `growth.interests.enabled`. OFF → no-op immédiat (inerte).
 * Asynchrone, en arrière-plan, aucun impact métier. Ne lève jamais. Borné.
 */
@Injectable()
export class InterestsCron {
  private readonly logger = new Logger('InterestsCron');

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly decay: InterestDecayService,
    private readonly weights: WeightsService,
  ) {}

  // Tous les jours à 03:20 UTC (heure creuse).
  @Cron('0 20 3 * * *')
  async decaySweep(): Promise<void> {
    try {
      if (!(await this.config.isEnabled())) return;
      if (!(await this.config.isInterestsEnabled())) return;

      const halfLife = await this.weights.param('decay.halfLifeDays', 180);
      const satK = await this.weights.param('score.saturationK', 50);
      const now = Date.now();

      // Rafraîchit uniquement les scores « anciens » (borné), pour lisser la charge.
      const rows = await this.ds.query(
        `SELECT id, score, last_event_at FROM mazadtn.growth_interest_scores
         WHERE last_event_at IS NOT NULL
           AND last_event_at < NOW() - INTERVAL '1 day'
         ORDER BY updated_at ASC LIMIT 5000`,
      );
      let updated = 0;
      for (const r of rows ?? []) {
        const lastMs = new Date(r.last_event_at).getTime();
        const decayed = this.decay.applyDecay(Number(r.score), lastMs, now, halfLife);
        const score0100 = this.decay.normalize0100(decayed, satK);
        await this.ds.query(
          `UPDATE mazadtn.growth_interest_scores SET score=$2, score_0_100=$3, updated_at=NOW() WHERE id=$1`,
          [r.id, decayed, score0100],
        );
        updated++;
      }

      // Marque les profils obsolètes (non recalculés depuis PROFILE_STALE_DAYS).
      await this.ds.query(
        `INSERT INTO mazadtn.growth_interest_audit (action, target, details)
         VALUES ('decay_sweep', 'ALL', $1)`,
        [JSON.stringify({ updated, staleDays: PROFILE_STALE_DAYS })],
      );
      if (updated) this.logger.log(`[Interests] decaySweep : ${updated} score(s) décrus`);
    } catch (e: any) {
      this.logger.warn(`decaySweep échec (non bloquant): ${e?.message}`);
    }
  }
}
