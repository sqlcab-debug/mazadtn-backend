/** Phase 3 — Types du Decision Engine. Recommandation uniquement, jamais d'action. */
export type Availability = 'AVAILABLE' | 'UNAVAILABLE';
export type Freshness = 'REALTIME' | 'LT_5MIN' | 'LT_1H' | 'LT_24H' | 'STALE' | 'UNKNOWN';
export type Grade = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';

export interface Signal {
  key: string;
  value: number | null;
  unit?: string;
  availability: Availability;
  confidence: Grade;
  freshness: Freshness;
  source: string;
  reason?: string;
}

export type AuctionPhase = 'DISCOVERY' | 'ACCELERATION' | 'URGENCY' | 'FINAL_PUSH' | 'ENDED' | 'UNKNOWN';
export type FunnelDiagnosis = 'TRAFFIC_GAP' | 'REGISTRATION_GAP' | 'BIDDER_GAP' | 'CONVERSION_HEALTHY' | 'INSUFFICIENT_DATA';
export type LotDecisionState = 'READY' | 'NEEDS_MARKETING' | 'NEEDS_CONTENT_FIX' | 'TOO_LATE' | 'INSUFFICIENT_DATA';

export type RecommendationType =
  | 'NO_ACTION' | 'IMPROVE_LOT_CONTENT' | 'GENERATE_CREATIVE' | 'CREATE_CAMPAIGN'
  | 'INCREASE_TRAFFIC' | 'CHANGE_CHANNEL_MIX' | 'SEND_REMINDER' | 'ACCELERATE_TIMING'
  | 'REVIEW_BUDGET' | 'PAUSE_RECOMMENDED' | 'TRACKING_FIX' | 'WAIT_FOR_MORE_DATA';
export type Severity = 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface Recommendation {
  type: RecommendationType;
  severity: Severity;
  reasonCode: string;
  humanReadableReason: string;
  supportingSignals: string[];
  confidence: Grade;
  expectedImpact: string; // 'UNKNOWN' si pas de modèle fiable
  risks: string[];
  requiredHumanAction: string;
  ruleId: string;
  ruleVersion: number;
}

/** Entrées normalisées (déterministes) pour le scoring/règles. */
export interface DecisionInputs {
  readiness: number | null;       // 0-100 (Marketing Readiness)
  timeToAuctionMs: number | null; // >0 avant début ; <0 après ; null inconnu
  auctionEnded: boolean;
  lotViews: number | null;
  uniqueVisitors: number | null;
  favorites: number | null;
  registrations: number | null;
  bidders: number | null;
  bids: number | null;
  attributionConfidence: Grade;
  trackingReady: boolean;
  hasApprovedCreative: boolean;
  hasActiveCampaign: boolean;
  sampleSize: number;             // volume total de signaux (pour low-sample)
  analyticsFreshness: Freshness;
  category?: string | null;
  sellerType?: string | null;
}
