import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { GROWTH_EVENT_CHANNEL } from '../../../common/growth-events';
import type { GrowthDomainMessage } from '../../../common/growth-events';
import { GrowthConfigService } from '../../growth-foundations/config/growth-config.service';
import { InterestSignalService } from '../engine/interest-signal.service';
import { InterestScoreService } from '../engine/interest-score.service';

/**
 * InterestsShadowListener — 3ᵉ consommateur du bus neutre `growth.domain-event`
 * (après le wiring G1.0 et les Smart Alerts G1.1). Indépendant, indépendamment gaté.
 *
 * GATE : `growth.enabled` ET `growth.interests.enabled`. OFF → sortie immédiate.
 * Écouteur async → `emit()` métier ne l'attend pas (aucun ralentissement). Ne lève JAMAIS.
 */
@Injectable()
export class InterestsShadowListener {
  private readonly logger = new Logger('InterestsShadow');

  constructor(
    private readonly config: GrowthConfigService,
    private readonly signals: InterestSignalService,
    private readonly scores: InterestScoreService,
  ) {}

  @OnEvent(GROWTH_EVENT_CHANNEL, { async: true })
  async onDomainEvent(msg: GrowthDomainMessage): Promise<void> {
    try {
      if (!(await this.config.isEnabled())) return;
      if (!(await this.config.isInterestsEnabled())) return;
      const extraction = await this.signals.extract(msg);
      await this.scores.ingest(extraction);
    } catch (e: any) {
      this.logger.warn(`onDomainEvent(${msg?.type}) échec (non bloquant): ${e?.message}`);
    }
  }
}
