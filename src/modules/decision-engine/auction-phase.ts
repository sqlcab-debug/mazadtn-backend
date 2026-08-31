import { AuctionPhase } from './decision.types';
const H = 3600000, D = 86400000;
/** Phase d'enchère DÉTERMINISTE selon le temps restant avant DÉBUT (ms). */
export function classifyPhase(timeToAuctionMs: number | null, ended: boolean): AuctionPhase {
  if (ended) return 'ENDED';
  if (timeToAuctionMs == null) return 'UNKNOWN';
  if (timeToAuctionMs <= 0) return 'URGENCY';       // vente commencée, pas finie
  if (timeToAuctionMs <= 6 * H) return 'FINAL_PUSH';
  if (timeToAuctionMs <= 3 * D) return 'URGENCY';
  if (timeToAuctionMs <= 7 * D) return 'ACCELERATION';
  return 'DISCOVERY';
}
