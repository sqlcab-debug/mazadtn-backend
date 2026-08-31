import { TemporalSnapshotRow } from './ml-readiness.types';
import { isUsableFeature } from './feature-registry';

/**
 * Construction d'un SNAPSHOT TEMPOREL : l'état d'un lot à un instant de décision (T),
 * avec UNIQUEMENT les features disponibles à T, et un label = résultat FUTUR autorisé.
 *
 * Instants de décision standard (avant le début de la vente) : J-7, J-3, J-1, H-3.
 */
const HOUR = 3600000;
const DAY = 86400000;
export const DECISION_OFFSETS_MS = [7 * DAY, 3 * DAY, 1 * DAY, 3 * HOUR];

/** Encodage numérique déterministe de la phase (aligné sur classifyPhase). */
export function phaseCode(timeToAuctionMs: number | null, ended: boolean): number {
  if (ended) return 0;                     // ENDED
  if (timeToAuctionMs == null) return -1;  // UNKNOWN
  const h = timeToAuctionMs / HOUR;
  if (timeToAuctionMs <= 0) return 4;      // FINAL_PUSH (vente en cours)
  if (h <= 6) return 4;                    // FINAL_PUSH
  if (h <= 48) return 3;                   // URGENCY
  if (h <= 24 * 7) return 2;               // ACCELERATION
  return 1;                                // DISCOVERY
}

/** Entrées brutes (déjà anonymisées) collectées AS-OF T pour un lot. */
export interface RawSnapshotInputs {
  entityId: string;
  decisionInstantMs: number;
  auctionStartMs: number | null;
  auctionEndMs: number | null;
  category?: string | null;
  sellerType?: string | null;
  marketingReadiness: number | null;
  lotViewsAsOf: number | null;
  favoritesAsOf: number | null;
  registrationsAsOf: number | null;
  biddersAsOf: number | null;
  bidsAsOf: number | null;
  campaignExists: boolean;
  trackingQuality: number | null;   // 0..1
  categoryPriorBidderRate: number | null; // 0..1, calculé sur ventes closes AVANT T
  /** Résultat FUTUR (après clôture) — sert au label uniquement, jamais en feature. */
  outcomeDistinctBidders: number | null;
  outcomeSold: boolean | null;
}

/** Calcule le label demandé à partir de l'issue future (jamais mis dans features). */
export function computeLabel(labelName: string, raw: RawSnapshotInputs): 0 | 1 | null {
  switch (labelName) {
    case 'LOT_GETS_BIDDER':
      return raw.outcomeDistinctBidders == null ? null : (raw.outcomeDistinctBidders >= 1 ? 1 : 0);
    case 'LOT_GETS_MULTIPLE_BIDDERS':
      return raw.outcomeDistinctBidders == null ? null : (raw.outcomeDistinctBidders >= 2 ? 1 : 0);
    case 'LOT_SOLD':
      return raw.outcomeSold == null ? null : (raw.outcomeSold ? 1 : 0);
    case 'HIGH_PRIORITY_MARKETING_NEED':
      return raw.outcomeDistinctBidders == null ? null : (raw.outcomeDistinctBidders === 0 ? 1 : 0);
    default:
      return null;
  }
}

/**
 * Transforme des entrées brutes AS-OF T en snapshot temporel : ne recopie QUE les
 * features usables (le registre exclut PII/FUTURE) et estampille chaque feature à T
 * (les valeurs AS-OF sont, par construction, connues à T → featureAsOfMs = T).
 */
export function buildSnapshot(raw: RawSnapshotInputs, labelName: string): TemporalSnapshotRow {
  const ttA = raw.auctionStartMs == null ? null : raw.auctionStartMs - raw.decisionInstantMs;
  const endedAtT = raw.auctionEndMs != null && raw.auctionEndMs <= raw.decisionInstantMs;
  const views = raw.lotViewsAsOf;
  const regs = raw.registrationsAsOf;
  const candidate: Record<string, number | boolean | null> = {
    marketingReadiness: raw.marketingReadiness,
    auctionPhaseCode: phaseCode(ttA, endedAtT),
    hoursRemaining: ttA == null ? null : Math.round(ttA / HOUR),
    lotViews: views,
    favorites: raw.favoritesAsOf,
    registrationsSoFar: regs,
    biddersSoFar: raw.biddersAsOf,
    bidsSoFar: raw.bidsAsOf,
    viewToRegistration: (views != null && views > 0 && regs != null) ? Number((regs / views).toFixed(4)) : null,
    campaignExists: raw.campaignExists,
    trackingQuality: raw.trackingQuality,
    categoryPriorBidderRate: raw.categoryPriorBidderRate,
  };
  const features: Record<string, number | boolean | null> = {};
  const featureAsOfMs: Record<string, number> = {};
  for (const [k, v] of Object.entries(candidate)) {
    if (!isUsableFeature(k)) continue; // garde-fou : n'inclure que des features autorisées
    features[k] = v;
    featureAsOfMs[k] = raw.decisionInstantMs; // AS-OF T par construction
  }
  return {
    entityId: raw.entityId,
    decisionInstantMs: raw.decisionInstantMs,
    auctionStartMs: raw.auctionStartMs,
    auctionEndMs: raw.auctionEndMs,
    category: raw.category ?? null,
    sellerType: raw.sellerType ?? null,
    features,
    featureAsOfMs,
    label: computeLabel(labelName, raw),
    labelName,
  };
}
