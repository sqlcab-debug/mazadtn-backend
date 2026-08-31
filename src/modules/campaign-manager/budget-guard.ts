/**
 * Phase 2 — Budget Guard DÉTERMINISTE (aucun LLM). Devise TND. Représentation en
 * millimes (entiers) pour éviter les flottants. Plafonds configurables (défaut SAFE).
 */
export interface BudgetCaps {
  maxCampaignBudgetTnd: number;
  maxDailyBudgetTnd: number;
  maxCampaignDurationDays: number;
  approvalThresholdTnd: number; // au-delà → approbation renforcée (MFA)
}

export const DEFAULT_BUDGET_CAPS: BudgetCaps = {
  maxCampaignBudgetTnd: 50000,
  maxDailyBudgetTnd: 5000,
  maxCampaignDurationDays: 60,
  approvalThresholdTnd: 2000,
};

export interface BudgetInput {
  currency: string;
  totalBudgetTnd: number;
  dailyBudgetTnd?: number | null;
  startAt: string | null;
  endAt: string | null;
}

export interface BudgetResult {
  valid: boolean;
  errors: string[];
  requiresReinforcedApproval: boolean;
  durationDays: number | null;
  /** millimes (entier) — évite les flottants. */
  totalMillimes: number;
}

const toMillimes = (tnd: number) => Math.round(Number(tnd) * 1000);

export function validateBudget(
  input: BudgetInput,
  caps: BudgetCaps = DEFAULT_BUDGET_CAPS,
): BudgetResult {
  const errors: string[] = [];
  const total = Number(input.totalBudgetTnd);
  const daily = input.dailyBudgetTnd == null ? null : Number(input.dailyBudgetTnd);

  if (String(input.currency).toUpperCase() !== 'TND') errors.push('Devise non supportée (TND requis)');
  if (!(total > 0)) errors.push('Budget total doit être > 0');
  if (total > caps.maxCampaignBudgetTnd) errors.push(`Budget total > plafond (${caps.maxCampaignBudgetTnd} TND)`);
  if (daily != null) {
    if (!(daily > 0)) errors.push('Budget quotidien doit être > 0');
    if (daily > caps.maxDailyBudgetTnd) errors.push(`Budget quotidien > plafond (${caps.maxDailyBudgetTnd} TND)`);
    if (total > 0 && daily > total) errors.push('Budget quotidien > budget total');
  }

  let durationDays: number | null = null;
  if (input.startAt && input.endAt) {
    const s = Date.parse(input.startAt), e = Date.parse(input.endAt);
    if (!isNaN(s) && !isNaN(e)) {
      durationDays = Math.ceil((e - s) / 86400000);
      if (durationDays <= 0) errors.push('Durée de campagne non positive');
      if (durationDays > caps.maxCampaignDurationDays) errors.push(`Durée > plafond (${caps.maxCampaignDurationDays} j)`);
    }
  }
  // Dépense estimée ≤ budget : daily × durée
  if (daily != null && durationDays != null && durationDays > 0) {
    const estimated = daily * durationDays;
    if (estimated > total) errors.push('Dépense estimée (quotidien × durée) > budget total');
  }

  return {
    valid: errors.length === 0,
    errors,
    requiresReinforcedApproval: total >= caps.approvalThresholdTnd,
    durationDays,
    totalMillimes: toMillimes(total),
  };
}
