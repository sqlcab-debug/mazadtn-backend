import { createHash } from 'crypto';
import { DecisionInputs } from './decision.types';
/**
 * Empreinte DÉTERMINISTE des signaux STABLES (exclut le delta temps volatil
 * timeToAuctionMs → utilise auctionEnded). Même contenu de signaux ⇒ même empreinte ;
 * un signal modifié ⇒ empreinte différente. Sert au cache/dédup.
 */
export function stableFingerprint(i: DecisionInputs): string {
  const stable = {
    readiness: i.readiness, auctionEnded: i.auctionEnded, lotViews: i.lotViews,
    uniqueVisitors: i.uniqueVisitors, favorites: i.favorites, registrations: i.registrations,
    bidders: i.bidders, bids: i.bids, attributionConfidence: i.attributionConfidence,
    trackingReady: i.trackingReady, hasApprovedCreative: i.hasApprovedCreative,
    hasActiveCampaign: i.hasActiveCampaign, category: i.category, sellerType: i.sellerType,
  };
  return createHash('sha256').update(JSON.stringify(stable)).digest('hex').slice(0, 64);
}
