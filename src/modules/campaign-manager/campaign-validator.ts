/**
 * Phase 2 — Validation métier centralisée d'un plan de campagne. DÉTERMINISTE.
 * Verdict : BLOCK (empêche approve/dry-run) · WARN (autorisé avec override audité) · PASS.
 */
export interface CampaignValidationInput {
  hasSale: boolean;
  lotIds: string[];
  approvedCreativeCount: number;
  rejectedOrInvalidCreativeCount: number;
  budgetValid: boolean;
  scheduleHasFutureStep: boolean;
  endInPast: boolean;
  destinationValid: boolean;
  utmValid: boolean;
  externalExecutionRequested: boolean;
  externalExecutionEnabled: boolean;
  lowReadinessLots: number;
}

export interface CampaignValidationResult {
  verdict: 'PASS' | 'WARN' | 'BLOCK';
  blocking: string[];
  warnings: string[];
}

export function validateCampaign(i: CampaignValidationInput): CampaignValidationResult {
  const blocking: string[] = [];
  const warnings: string[] = [];

  if (!i.hasSale && i.lotIds.length === 0) blocking.push('Aucune vente ni lot cible');
  if (i.approvedCreativeCount === 0) blocking.push('Aucun créatif APPROVED');
  if (i.rejectedOrInvalidCreativeCount > 0) blocking.push('Créatif REJECTED/INVALID rattaché');
  if (!i.budgetValid) blocking.push('Budget invalide');
  if (i.endInPast) blocking.push('Date de fin dans le passé');
  if (!i.scheduleHasFutureStep) blocking.push('Aucune étape de calendrier future');
  if (!i.destinationValid) blocking.push('URL de destination invalide');
  if (!i.utmValid) blocking.push('UTM invalides');
  if (i.externalExecutionRequested && !i.externalExecutionEnabled)
    blocking.push('Exécution externe demandée alors qu\'elle est désactivée');

  if (i.lowReadinessLots > 0) warnings.push(`${i.lowReadinessLots} lot(s) à faible readiness`);

  const verdict = blocking.length ? 'BLOCK' : warnings.length ? 'WARN' : 'PASS';
  return { verdict, blocking, warnings };
}
