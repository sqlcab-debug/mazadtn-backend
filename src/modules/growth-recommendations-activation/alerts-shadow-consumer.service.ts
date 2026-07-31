import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { GROWTH_ALERT_MATCHED_CHANNEL } from '../../common/growth-events';
import type { AlertMatchedMessage } from '../../common/growth-events';
import { GrowthConfigService } from '../growth-foundations/config/growth-config.service';
import { RecommendationService } from '../growth-recommendations/engine/recommendation.service';
import { RecoScope } from '../growth-recommendations/growth-recommendations.constants';
import { ExposureLogService } from './exposure-log.service';
import { ExposureContext } from './activation.constants';

/**
 * AlertsShadowConsumerService — Smart Alerts consomme le Recommendation Core EN SHADOW.
 *
 * À chaque match d'alerte (signal neutre `growth.alert.matched`), calcule un score de
 * pertinence via le Recommendation Core et écrit une DÉCISION shadow. Ne modifie JAMAIS
 * l'alerte réelle, n'envoie AUCUNE notification. Gaté (activation + alerts). Ne lève jamais.
 * Prépare le futur tri intelligent des alertes.
 */
@Injectable()
export class AlertsShadowConsumerService {
  private readonly logger = new Logger('RecoAlertsShadow');
  private readonly stats = { received: 0, enriched: 0, notRecommended: 0, skipped: 0, errors: 0 };

  constructor(
    private readonly config: GrowthConfigService,
    private readonly reco: RecommendationService,
    private readonly exposure: ExposureLogService,
  ) {}

  getStats() {
    return { ...this.stats };
  }

  @OnEvent(GROWTH_ALERT_MATCHED_CHANNEL, { async: true })
  async onAlertMatched(msg: AlertMatchedMessage): Promise<void> {
    try {
      this.stats.received++;
      if (!(await this.config.isEnabled())) { this.stats.skipped++; return; }
      if (!(await this.config.isRecoActivationEnabled())) { this.stats.skipped++; return; }
      if (!(await this.config.isRecoAlertsEnabled())) { this.stats.skipped++; return; }
      if (!msg?.userId) { this.stats.skipped++; return; }

      // Recommandations shadow de l'utilisateur (cache réutilisé).
      const recs = await this.reco.recommend(msg.userId, RecoScope.LOTS);
      const items: any[] = recs?.items ?? [];

      // Le lot alerté est-il aussi recommandé ? → score de pertinence + rang.
      let rank: number | null = null;
      let score = 0;
      let explanation: any = [];
      if (msg.lotId) {
        const idx = items.findIndex((it) => it.lotId === msg.lotId);
        if (idx >= 0) { rank = idx + 1; score = items[idx].score ?? 0; explanation = items[idx].explanation ?? []; }
      }

      const enriched = rank !== null;
      if (enriched) this.stats.enriched++; else this.stats.notRecommended++;

      await this.exposure.writeDecision({
        userId: msg.userId,
        context: ExposureContext.SMART_ALERT,
        lotId: msg.lotId ?? null,
        saleId: msg.saleId ?? null,
        matchId: msg.matchId ?? null,
        score,
        rank,
        explanation,
        decision: enriched ? 'alert_enriched' : 'alert_not_recommended',
        source: 'smart_alert',
      });
    } catch (e: any) {
      this.stats.errors++;
      this.logger.warn(`onAlertMatched(${msg?.userId}) échec (non bloquant): ${e?.message}`);
    }
  }
}
