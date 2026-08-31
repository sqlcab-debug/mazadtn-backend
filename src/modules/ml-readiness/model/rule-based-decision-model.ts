import { DecisionModel, ModelMetadata } from './decision-model.interface';
import { DecisionInputs, Grade, Freshness } from '../../decision-engine/decision.types';
import { evaluate } from '../../decision-engine/rule-engine';

/**
 * RuleBasedDecisionModel — enveloppe le Rule Engine (GATE 5) derrière l'abstraction
 * DecisionModel : c'est la BASELINE OFFICIELLE. Le ML doit la battre pour être candidat.
 * Il RECONSTRUIT DecisionInputs depuis le vecteur de features (mêmes signaux) et dérive
 * une probabilité DÉTERMINISTE alignée sur le label. Aucun apprentissage, aucun aléa.
 */
const HOUR = 3600000;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

export function featureMapToInputs(m: Record<string, number>): DecisionInputs {
  const hours = m.hoursRemaining;
  return {
    readiness: m.marketingReadiness ?? null,
    timeToAuctionMs: hours == null ? null : hours * HOUR,
    auctionEnded: (m.auctionPhaseCode ?? -1) === 0,
    lotViews: m.lotViews ?? null,
    uniqueVisitors: m.lotViews ?? null,
    favorites: m.favorites ?? null,
    registrations: m.registrationsSoFar ?? null,
    bidders: m.biddersSoFar ?? null,
    bids: m.bidsSoFar ?? null,
    attributionConfidence: ((m.trackingQuality ?? 0) >= 0.5 ? 'MEDIUM' : 'LOW') as Grade,
    trackingReady: (m.trackingQuality ?? 0) >= 0.3,
    hasApprovedCreative: false,
    hasActiveCampaign: (m.campaignExists ?? 0) >= 1,
    sampleSize: (m.lotViews ?? 0) + (m.registrationsSoFar ?? 0) + (m.bidsSoFar ?? 0),
    analyticsFreshness: 'LT_24H' as Freshness,
    category: null, sellerType: null,
  };
}

export class RuleBasedDecisionModel implements DecisionModel {
  constructor(private readonly featureNames: string[], private readonly labelName: string) {}

  private toMap(x: number[]): Record<string, number> {
    const m: Record<string, number> = {};
    this.featureNames.forEach((n, i) => { m[n] = x[i]; });
    return m;
  }

  predict(x: number[]): number {
    const inputs = featureMapToInputs(this.toMap(x));
    const res = evaluate(inputs);
    // engagementGap/conversionGap élevés ⇒ faible probabilité d'enchérisseur naturel.
    const gap = (0.6 * (res.components.engagementGap ?? 50) + 0.4 * (res.components.conversionGap ?? 50)) / 100;
    const pBidder = clamp01(1 - gap);
    if (this.labelName === 'HIGH_PRIORITY_MARKETING_NEED') return clamp01(res.priorityScore / 100);
    if (this.labelName === 'LOT_GETS_MULTIPLE_BIDDERS' || this.labelName === 'LOT_SOLD') return clamp01(pBidder * 0.85);
    return pBidder; // LOT_GETS_BIDDER par défaut
  }
  predictBatch(xs: number[][]): number[] { return xs.map((x) => this.predict(x)); }
  getVersion(): string { return 'RULES_V1'; }
  getMetadata(): ModelMetadata {
    return { modelName: 'RuleBasedDecisionModel', modelVersion: 'RULES_V1', featureVersion: 'n/a', trainedAtIso: null, datasetFingerprint: null };
  }
}
