import { ReadinessStatus, UseCaseAssessment } from './ml-readiness.types';

/**
 * Évaluation des cas d'usage ML candidats. Il est parfaitement acceptable qu'un SEUL cas
 * soit candidat (ou aucun). Contraintes structurelles honnêtes :
 *  - BUDGET_OPTIMIZATION : NOT_READY tant qu'il n'existe pas d'historique réel spend↔résultats
 *    (les campagnes sont en DRY-RUN → aucun spend/impression/clic réel — jamais un ground truth).
 *  - CHANNEL_OPTIMIZATION : NOT_READY sans métriques provider (impressions/clics/spend).
 *  - AUCTION_OUTCOME : dépend du prix de réserve/paiement (données financières incomplètes).
 */
export interface UseCaseContext {
  datasetStatus: ReadinessStatus;   // readiness du dataset promotion/bidder
  sampleAdequate: boolean;
  hasBidderLabel: boolean;
  hasSoldLabel: boolean;
  hasProviderMetrics: boolean;      // impressions/clics/spend réels
  hasRealCampaignSpendHistory: boolean;
  financialDataComplete: boolean;
}

const worse = (a: ReadinessStatus, b: ReadinessStatus): ReadinessStatus => {
  const rank = { NOT_READY: 0, PARTIALLY_READY: 1, READY: 2 } as const;
  return rank[a] <= rank[b] ? a : b;
};

export function assessUseCases(ctx: UseCaseContext): UseCaseAssessment[] {
  const out: UseCaseAssessment[] = [];

  out.push({
    key: 'PROMOTION_PRIORITY', title: 'Priorité de promotion',
    businessValue: 'HIGH', labelAvailable: ctx.hasBidderLabel, featureAvailable: true, sampleAdequate: ctx.sampleAdequate,
    risk: 'LOW', explainability: 'HIGH',
    dataReadiness: ctx.hasBidderLabel ? ctx.datasetStatus : 'NOT_READY',
    recommendedNow: false,
    reasons: ['Le Rule Engine couvre déjà ce besoin (baseline). ML seulement si backtest le bat en SHADOW.'],
  });

  out.push({
    key: 'BIDDER_PROBABILITY', title: 'Probabilité d\'enchérisseur',
    businessValue: 'HIGH', labelAvailable: ctx.hasBidderLabel, featureAvailable: true, sampleAdequate: ctx.sampleAdequate,
    risk: 'MEDIUM', explainability: 'MEDIUM',
    dataReadiness: ctx.hasBidderLabel ? ctx.datasetStatus : 'NOT_READY',
    recommendedNow: false,
    reasons: ['Label LOT_GETS_BIDDER calculable ; readiness dépend du volume/historique réels.'],
  });

  out.push({
    key: 'CHANNEL_OPTIMIZATION', title: 'Optimisation des canaux',
    businessValue: 'MEDIUM', labelAvailable: false, featureAvailable: ctx.hasProviderMetrics, sampleAdequate: false,
    risk: 'HIGH', explainability: 'MEDIUM',
    dataReadiness: 'NOT_READY',
    recommendedNow: false,
    reasons: ['Aucune métrique provider (impressions/clics/spend) → impossible d\'apprendre un « canal gagnant ».'],
  });

  out.push({
    key: 'BUDGET_OPTIMIZATION', title: 'Optimisation du budget',
    businessValue: 'MEDIUM', labelAvailable: false, featureAvailable: false, sampleAdequate: false,
    risk: 'HIGH', explainability: 'LOW',
    dataReadiness: 'NOT_READY',
    recommendedNow: false,
    reasons: ['Campagnes en DRY-RUN → aucun historique réel spend↔résultats. Ne jamais entraîner sur des budgets DRY-RUN.'],
  });

  out.push({
    key: 'AUCTION_OUTCOME', title: 'Prédiction de résultat de vente',
    businessValue: 'MEDIUM', labelAvailable: ctx.hasSoldLabel, featureAvailable: true, sampleAdequate: ctx.sampleAdequate,
    risk: 'MEDIUM', explainability: 'MEDIUM',
    dataReadiness: ctx.hasSoldLabel && ctx.financialDataComplete ? worse(ctx.datasetStatus, 'PARTIALLY_READY') : 'NOT_READY',
    recommendedNow: false,
    reasons: ['Dépend du prix de réserve et du paiement ; données financières incomplètes → prudence.'],
  });

  return out;
}
