/**
 * Phase 2 — Performance de campagne. Sémantique N/A stricte : une métrique provider
 * NON connectée = 'N/A', jamais 0. Les métriques INTERNES réellement mesurées sont
 * des nombres (y compris 0 si réellement zéro).
 */
export type Metric = number | 'N/A';

export interface CampaignPerformance {
  // Provider (Meta/Google/…) — N/A en dry-run / non connecté
  impressions: Metric; clicks: Metric; spendTnd: Metric; ctr: Metric; cpc: Metric; cpm: Metric;
  // Interne (mesuré via attribution/analytics)
  sessions: number; lotViews: number; registrations: number; favorites: number;
  bidders: number; bids: number; wins: number; payments: number; commissionTnd: number;
  // Dérivés — N/A si dénominateur/spend indisponible
  costPerRegistration: Metric; costPerBidder: Metric; roas: Metric;
  visitToRegistration: Metric; registrationToBidder: Metric; bidderToWin: Metric;
}

export interface InternalMetrics {
  sessions: number; lotViews: number; registrations: number; favorites: number;
  bidders: number; bids: number; wins: number; payments: number; commissionTnd: number;
}

/** providerConnected=false (dry-run) → toutes métriques provider + coûts + ROAS = N/A. */
export function computePerformance(m: InternalMetrics, providerConnected: boolean): CampaignPerformance {
  const NA: Metric = 'N/A';
  const ratio = (num: number, den: number): Metric => (den > 0 ? Math.round((num / den) * 1000) / 1000 : 'N/A');
  return {
    impressions: providerConnected ? 0 : NA,
    clicks: providerConnected ? 0 : NA,
    spendTnd: providerConnected ? 0 : NA,
    ctr: NA, cpc: NA, cpm: NA,
    sessions: m.sessions, lotViews: m.lotViews, registrations: m.registrations, favorites: m.favorites,
    bidders: m.bidders, bids: m.bids, wins: m.wins, payments: m.payments, commissionTnd: m.commissionTnd,
    // coûts/ROAS nécessitent un spend réel → N/A en dry-run
    costPerRegistration: NA, costPerBidder: NA, roas: NA,
    visitToRegistration: ratio(m.registrations, m.sessions),
    registrationToBidder: ratio(m.bidders, m.registrations),
    bidderToWin: ratio(m.wins, m.bidders),
  };
}
