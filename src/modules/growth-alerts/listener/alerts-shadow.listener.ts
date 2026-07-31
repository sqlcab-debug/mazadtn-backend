import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { GROWTH_EVENT_CHANNEL } from '../../../common/growth-events';
import type { GrowthDomainMessage } from '../../../common/growth-events';
import { GrowthConfigService } from '../../growth-foundations/config/growth-config.service';
import { AlertMatchService } from '../engine/alert-match.service';

/**
 * AlertsShadowListener — 2ᵉ consommateur du bus neutre `growth.domain-event`
 * (le 1ᵉʳ étant GrowthWiringService/G1.0). Indépendant et indépendamment gaté.
 *
 * GATE : `growth.enabled` ET `growth.alerts.enabled`. Si l'un est OFF → sortie
 * immédiate (aucun calcul). Écouteur async → `emit()` métier ne l'attend pas
 * (aucun ralentissement). Ne lève JAMAIS.
 */
@Injectable()
export class AlertsShadowListener {
  private readonly logger = new Logger('AlertsShadow');

  constructor(
    private readonly config: GrowthConfigService,
    private readonly match: AlertMatchService,
  ) {}

  @OnEvent(GROWTH_EVENT_CHANNEL, { async: true })
  async onDomainEvent(msg: GrowthDomainMessage): Promise<void> {
    try {
      if (!(await this.config.isEnabled())) return;
      if (!(await this.config.isAlertsEnabled())) return;
      await this.match.processEvent(msg);
    } catch (e: any) {
      this.logger.warn(`onDomainEvent(${msg?.type}) échec (non bloquant): ${e?.message}`);
    }
  }
}
