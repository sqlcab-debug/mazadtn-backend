import { DecisionInputs, Grade } from './decision.types';
import { DEFAULT_BUDGET_CAPS, BudgetCaps } from '../campaign-manager/budget-guard';
/**
 * Recommandation de budget DÉTERMINISTE, bornée par le Budget Guard Phase 2.
 * N/A si données insuffisantes (jamais de pseudo-optimal inventé). N'engage AUCUNE dépense.
 */
export interface BudgetReco { recommendedBudgetTnd: number | null; minBudgetTnd: number | null; maxBudgetTnd: number | null; confidence: Grade; reason: string; }

export function recommendBudget(i: DecisionInputs, confidence: Grade, caps: BudgetCaps = DEFAULT_BUDGET_CAPS): BudgetReco {
  if (confidence === 'UNKNOWN' || i.sampleSize < 10) {
    return { recommendedBudgetTnd: null, minBudgetTnd: null, maxBudgetTnd: null, confidence: 'UNKNOWN', reason: 'Données insuffisantes — WAIT_FOR_MORE_DATA' };
  }
  // Base prudente : proportionnelle au déficit de trafic, bornée par les caps.
  const views = i.lotViews ?? 0;
  const deficit = views < 50 ? 1 : views < 200 ? 0.5 : 0.2;
  let rec = Math.round(200 + 800 * deficit); // 200..1000 TND
  rec = Math.min(rec, caps.maxCampaignBudgetTnd);
  const min = Math.max(50, Math.round(rec * 0.5));
  const max = Math.min(caps.maxCampaignBudgetTnd, Math.round(rec * 2));
  return { recommendedBudgetTnd: rec, minBudgetTnd: min, maxBudgetTnd: max, confidence, reason: 'Budget prudent basé sur le déficit de trafic (borné par le Budget Guard)' };
}
