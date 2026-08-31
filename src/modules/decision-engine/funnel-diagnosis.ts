import { DecisionInputs, FunnelDiagnosis } from './decision.types';
/**
 * Diagnostic d'entonnoir DÉTERMINISTE. INSUFFICIENT_DATA si échantillon trop faible
 * (jamais de conclusion sur 2 visiteurs). Seuils configurables.
 */
export interface FunnelThresholds { minViews: number; minRegForBidderCheck: number; viewToRegLow: number; regToBidderLow: number; }
export const DEFAULT_FUNNEL: FunnelThresholds = { minViews: 30, minRegForBidderCheck: 10, viewToRegLow: 0.03, regToBidderLow: 0.25 };

export function diagnoseFunnel(i: DecisionInputs, t: FunnelThresholds = DEFAULT_FUNNEL): FunnelDiagnosis {
  const views = i.lotViews ?? 0;
  const regs = i.registrations ?? 0;
  const bidders = i.bidders ?? 0;
  if (i.sampleSize < 10 || i.lotViews == null) return 'INSUFFICIENT_DATA';
  if (views < t.minViews) return 'TRAFFIC_GAP';
  // Assez de trafic → regarder la conversion en inscription
  if (regs / Math.max(1, views) < t.viewToRegLow) return 'REGISTRATION_GAP';
  // Assez d'inscriptions → regarder l'activation enchérisseur
  if (regs >= t.minRegForBidderCheck && bidders / Math.max(1, regs) < t.regToBidderLow) return 'BIDDER_GAP';
  return 'CONVERSION_HEALTHY';
}
