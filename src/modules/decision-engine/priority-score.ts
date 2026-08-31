import { DecisionInputs } from './decision.types';
import { classifyPhase } from './auction-phase';
/**
 * Promotion Priority Score DÉTERMINISTE (0-100) : URGENCE/OPPORTUNITÉ marketing,
 * distinct du Marketing Readiness. Pondérations centralisées. N/A → contribution neutre.
 */
export const DECISION_WEIGHTS = {
  urgency: 25, engagementGap: 25, conversionGap: 20, readinessLever: 15, campaignGap: 10, businessValue: 5,
} as const;

export interface PriorityResult { score: number; components: Record<string, number>; }

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function computePriority(i: DecisionInputs): PriorityResult {
  const phase = classifyPhase(i.timeToAuctionMs, i.auctionEnded);
  const c: Record<string, number> = {};
  // Urgence selon la phase
  c.urgency = phase === 'FINAL_PUSH' ? 100 : phase === 'URGENCY' ? 80 : phase === 'ACCELERATION' ? 55 : phase === 'DISCOVERY' ? 30 : 0;
  // Engagement gap : peu de vues = fort besoin marketing
  const views = i.lotViews;
  c.engagementGap = views == null ? 50 : views < 30 ? 90 : views < 100 ? 60 : views < 300 ? 30 : 10;
  // Conversion gap : vues OK mais peu d'enchérisseurs
  if (views != null && views >= 30 && i.bidders != null) {
    const ratio = i.bidders / Math.max(1, views);
    c.conversionGap = ratio < 0.01 ? 80 : ratio < 0.03 ? 50 : 15;
  } else c.conversionGap = 40;
  // Levier readiness : si prêt, on peut pousser ; si pas prêt, priorité acquisition réduite
  c.readinessLever = i.readiness == null ? 40 : i.readiness >= 70 ? 80 : i.readiness >= 40 ? 40 : 10;
  // Campaign gap : pas de campagne active = plus prioritaire
  c.campaignGap = i.hasActiveCampaign ? 10 : 70;
  // Valeur business (placeholder neutre)
  c.businessValue = 50;

  let sum = 0, wsum = 0;
  for (const [k, w] of Object.entries(DECISION_WEIGHTS)) { sum += c[k] * w; wsum += w; }
  let score = clamp(sum / wsum);
  if (phase === 'ENDED') score = 0; // vente terminée → aucune priorité de promotion
  return { score, components: c };
}
