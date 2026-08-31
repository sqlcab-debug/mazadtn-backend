import { FeatureDefinition, FeatureSet } from './ml-readiness.types';

/**
 * FeatureRegistry VERSIONNÉ — source unique des features autorisées pour le ML.
 *
 * Chaque feature déclare son risque de fuite (leakageRisk) et son risque PII.
 * - leakageRisk = 'FUTURE'  → INTERDITE comme feature d'une prédiction antérieure.
 * - piiRisk = true          → INTERDITE (aucune donnée personnelle ne va au ML).
 * Seules les features `usable` d'un FeatureSet peuvent entrer dans un dataset.
 */

/** Features AUTORISÉES (agrégées / métier non personnelles / disponibles à l'instant T). */
export const FEATURE_DEFINITIONS: FeatureDefinition[] = [
  { name: 'marketingReadiness', version: 1, source: 'marketing-content/readiness', type: 'numeric', availabilityPct: 100, missingPct: 0, freshness: 'REALTIME', historicalDepthDays: null, piiRisk: false, leakageRisk: 'NONE', usable: true, reason: 'Score déterministe calculable à tout instant.' },
  { name: 'auctionPhaseCode', version: 1, source: 'decision-engine/auction-phase', type: 'numeric', availabilityPct: 100, missingPct: 0, freshness: 'REALTIME', historicalDepthDays: null, piiRisk: false, leakageRisk: 'NONE', usable: true, reason: 'Dérivé du temps restant à l\'instant T.' },
  { name: 'hoursRemaining', version: 1, source: 'sales/lots timing', type: 'numeric', availabilityPct: 95, missingPct: 5, freshness: 'REALTIME', historicalDepthDays: null, piiRisk: false, leakageRisk: 'NONE', usable: true, reason: 'Connu à l\'instant de décision.' },
  { name: 'lotViews', version: 1, source: 'lots.view_count', type: 'numeric', availabilityPct: 90, missingPct: 10, freshness: 'LT_24H', historicalDepthDays: null, piiRisk: false, leakageRisk: 'POSSIBLE', usable: true, reason: 'Compteur cumulé — utiliser la valeur AS-OF T (pas le total final).' },
  { name: 'favorites', version: 1, source: 'lot_favorites', type: 'numeric', availabilityPct: 60, missingPct: 40, freshness: 'LT_24H', historicalDepthDays: null, piiRisk: false, leakageRisk: 'POSSIBLE', usable: true, reason: 'Comptage agrégé AS-OF T.' },
  { name: 'registrationsSoFar', version: 1, source: 'sale_registrations', type: 'numeric', availabilityPct: 70, missingPct: 30, freshness: 'LT_24H', historicalDepthDays: null, piiRisk: false, leakageRisk: 'POSSIBLE', usable: true, reason: 'Inscriptions à la vente connues à T (agrégé).' },
  { name: 'biddersSoFar', version: 1, source: 'bids (distinct bidder)', type: 'numeric', availabilityPct: 70, missingPct: 30, freshness: 'LT_24H', historicalDepthDays: null, piiRisk: false, leakageRisk: 'POSSIBLE', usable: true, reason: 'Enchérisseurs distincts AVANT T uniquement.' },
  { name: 'bidsSoFar', version: 1, source: 'bids (count)', type: 'numeric', availabilityPct: 70, missingPct: 30, freshness: 'LT_24H', historicalDepthDays: null, piiRisk: false, leakageRisk: 'POSSIBLE', usable: true, reason: 'Enchères posées AVANT T uniquement.' },
  { name: 'viewToRegistration', version: 1, source: 'derived', type: 'numeric', availabilityPct: 65, missingPct: 35, freshness: 'LT_24H', historicalDepthDays: null, piiRisk: false, leakageRisk: 'POSSIBLE', usable: true, reason: 'Ratio agrégé AS-OF T.' },
  { name: 'campaignExists', version: 1, source: 'growth_campaign_plan', type: 'boolean', availabilityPct: 100, missingPct: 0, freshness: 'REALTIME', historicalDepthDays: null, piiRisk: false, leakageRisk: 'NONE', usable: true, reason: 'Existence d\'un plan (DRAFT/DRY-RUN) à T.' },
  { name: 'trackingQuality', version: 1, source: 'attribution/consent', type: 'numeric', availabilityPct: 40, missingPct: 60, freshness: 'LT_24H', historicalDepthDays: null, piiRisk: false, leakageRisk: 'NONE', usable: true, reason: 'Indice agrégé de complétude du tracking.' },
  { name: 'categoryPriorBidderRate', version: 1, source: 'derived category benchmark', type: 'numeric', availabilityPct: 50, missingPct: 50, freshness: 'BATCH', historicalDepthDays: 180, piiRisk: false, leakageRisk: 'POSSIBLE', usable: true, reason: 'Taux historique de la catégorie calculé UNIQUEMENT sur des ventes closes AVANT T.' },

  // ── Features INTERDITES (déclarées pour rejet explicite) ──
  { name: 'finalBid', version: 1, source: 'bids (max after end)', type: 'numeric', availabilityPct: 100, missingPct: 0, freshness: 'BATCH', historicalDepthDays: null, piiRisk: false, leakageRisk: 'FUTURE', usable: false, reason: 'Connu seulement à la clôture — FUITE.' },
  { name: 'winnerUserId', version: 1, source: 'bids winner', type: 'categorical', availabilityPct: 100, missingPct: 0, freshness: 'BATCH', historicalDepthDays: null, piiRisk: true, leakageRisk: 'FUTURE', usable: false, reason: 'PII + connu après clôture — INTERDIT.' },
  { name: 'paymentStatus', version: 1, source: 'payments', type: 'categorical', availabilityPct: 100, missingPct: 0, freshness: 'BATCH', historicalDepthDays: null, piiRisk: false, leakageRisk: 'FUTURE', usable: false, reason: 'Post-clôture — FUITE.' },
  { name: 'settlementAmount', version: 1, source: 'financial-settlement', type: 'numeric', availabilityPct: 100, missingPct: 0, freshness: 'BATCH', historicalDepthDays: null, piiRisk: false, leakageRisk: 'FUTURE', usable: false, reason: 'Post-clôture — FUITE.' },
  { name: 'finalCommission', version: 1, source: 'financial-settlement', type: 'numeric', availabilityPct: 100, missingPct: 0, freshness: 'BATCH', historicalDepthDays: null, piiRisk: false, leakageRisk: 'FUTURE', usable: false, reason: 'Post-clôture — FUITE.' },
  { name: 'sellerEmail', version: 1, source: 'users', type: 'categorical', availabilityPct: 100, missingPct: 0, freshness: 'REALTIME', historicalDepthDays: null, piiRisk: true, leakageRisk: 'NONE', usable: false, reason: 'PII — INTERDIT.' },
  { name: 'visitorIdRaw', version: 1, source: 'growth_visitor_session', type: 'categorical', availabilityPct: 100, missingPct: 0, freshness: 'REALTIME', historicalDepthDays: null, piiRisk: true, leakageRisk: 'NONE', usable: false, reason: 'Identifiant brut — INTERDIT (agrégats seulement).' },
];

const BY_NAME = new Map(FEATURE_DEFINITIONS.map((f) => [f.name, f]));

export function getFeature(name: string): FeatureDefinition | undefined {
  return BY_NAME.get(name);
}

export function isUsableFeature(name: string): boolean {
  const f = BY_NAME.get(name);
  return !!f && f.usable && !f.piiRisk && f.leakageRisk !== 'FUTURE';
}

/** FeatureSets versionnés (reproductibilité). */
export const FEATURE_SETS: Record<string, FeatureSet> = {
  PROMOTION_PRIORITY_FEATURES_V1: {
    version: 'PROMOTION_PRIORITY_FEATURES_V1',
    featureNames: [
      'marketingReadiness', 'auctionPhaseCode', 'hoursRemaining', 'lotViews',
      'favorites', 'registrationsSoFar', 'biddersSoFar', 'bidsSoFar',
      'viewToRegistration', 'campaignExists', 'trackingQuality', 'categoryPriorBidderRate',
    ],
  },
  BIDDER_PROBABILITY_FEATURES_V1: {
    version: 'BIDDER_PROBABILITY_FEATURES_V1',
    featureNames: [
      'marketingReadiness', 'auctionPhaseCode', 'hoursRemaining', 'lotViews',
      'favorites', 'registrationsSoFar', 'viewToRegistration', 'campaignExists',
      'trackingQuality', 'categoryPriorBidderRate',
    ],
  },
};

export interface FeatureSetValidation {
  valid: boolean;
  unknown: string[];
  forbidden: { name: string; reason: string }[];
  usable: string[];
}

/** Valide un FeatureSet : rejette features inconnues et interdites (PII/FUTURE). */
export function validateFeatureSet(featureNames: string[]): FeatureSetValidation {
  const unknown: string[] = [];
  const forbidden: { name: string; reason: string }[] = [];
  const usable: string[] = [];
  for (const name of featureNames) {
    const f = BY_NAME.get(name);
    if (!f) { unknown.push(name); continue; }
    if (f.piiRisk) { forbidden.push({ name, reason: 'PII' }); continue; }
    if (f.leakageRisk === 'FUTURE') { forbidden.push({ name, reason: 'FUTURE_LEAKAGE' }); continue; }
    if (!f.usable) { forbidden.push({ name, reason: 'NOT_USABLE' }); continue; }
    usable.push(name);
  }
  return { valid: unknown.length === 0 && forbidden.length === 0, unknown, forbidden, usable };
}

export function getFeatureSet(version: string): FeatureSet {
  const fs = FEATURE_SETS[version];
  if (!fs) throw new Error(`FeatureSet inconnu: ${version}`);
  return fs;
}
