/**
 * PALIER 2.5 — DÉCISION FINANCIÈRE OFFICIELLE UNIQUE (immuable, sans effet de bord).
 *
 * Une seule décision par clôture de lot détermine TOUS les montants du règlement.
 * Le settlement CONSOMME cette décision (il ne recalcule plus rien). Selon le flag :
 *   - COMMISSION_ENGINE_V2_ENABLED=false → décision F0 (platform_commission_percent figé) ;
 *   - COMMISSION_ENGINE_V2_ENABLED=true  → décision V2 (taux vendeur par catégorie, résolveur).
 * Le moteur non officiel est exécuté en comparateur (shadow) et n'altère JAMAIS la décision.
 *
 * Montants en `number` + arrondi millime (round3), cohérent avec le modèle F0 existant
 * (le projet n'utilise pas de type Decimal ; NUMERIC en base, number+round3 en calcul).
 */

export type CommissionEngineSource = 'F0' | 'V2';

export type CommissionRuleSource =
  | 'DIRECT' // règle category_uuid directe (V2 EXACT)
  | 'PARENT' // règle héritée d'un parent (V2 PARENT)
  | 'GLOBAL' // règle globale (V2 GLOBAL)
  | 'LEGACY' // fallback commission_category_mapping (V2 source=mapping)
  | 'F0_FIXED' // taux figé sale_financial_terms (F0)
  | 'UNKNOWN';

export interface OfficialCommissionDecision {
  engine: CommissionEngineSource;

  lotId: string;
  saleId: string | null;
  categoryId: string | null;

  hammerPrice: number; // prix adjugé

  sellerRatePercent: number; // = platform_commission_percent (commission vendeur)
  sellerCommissionAmount: number; // TTC déduite du vendeur
  sellerCommissionHt: number;
  sellerCommissionVat: number;

  buyerRate: number; // TOUJOURS 0 (modèle courtier)
  buyerFeeAmount: number; // TOUJOURS 0

  bailiffCommissionTtc: number;

  vatRate: number;
  vatAmount: number; // = sellerCommissionVat (part TVA de la commission)

  sellerNetAmount: number; // hammer − sellerCommission − bailiff

  ruleId: number | null;
  ruleSource: CommissionRuleSource;

  currency: string;
  calculatedAt: Date;
  correlationId: string;
}

/** PALIER 2.8 — classification STRICTE (enum, jamais de chaîne libre). */
export enum CommissionComparisonClassification {
  EXACT_MATCH = 'EXACT_MATCH',
  ROUNDING_DIFFERENCE = 'ROUNDING_DIFFERENCE',
  EXPECTED_RULE_DIFFERENCE = 'EXPECTED_RULE_DIFFERENCE',
  CONFIGURATION_DIFFERENCE = 'CONFIGURATION_DIFFERENCE',
  HIERARCHY_DIFFERENCE = 'HIERARCHY_DIFFERENCE',
  LEGACY_DIFFERENCE = 'LEGACY_DIFFERENCE',
  BUG_F0 = 'BUG_F0',
  BUG_V2 = 'BUG_V2',
  UNKNOWN = 'UNKNOWN',
}

export type CommissionEngineId = CommissionEngineSource; // 'F0' | 'V2'

/**
 * PALIER 2.8 — contexte de comparaison BIDIRECTIONNEL. L'orientation dépend du
 * moteur OFFICIEL (jamais figée sur F0). Différence = comparaison − officiel.
 */
export interface CommissionComparisonContext {
  officialEngine: CommissionEngineId;
  comparisonEngine: CommissionEngineId;
  officialDecision: OfficialCommissionDecision;
  comparisonDecision: OfficialCommissionDecision;
}

export interface CommissionComparisonResult {
  officialEngine: CommissionEngineId;
  comparisonEngine: CommissionEngineId;
  // convention d'orientation appliquée
  comparisonDirection: string; // ex. 'V2 - F0' ou 'F0 - V2'
  officialSellerRatePercent: number;
  comparisonSellerRatePercent: number;
  officialSellerCommissionAmount: number;
  comparisonSellerCommissionAmount: number;
  officialVatAmount: number;
  comparisonVatAmount: number;
  officialSellerNetAmount: number;
  comparisonSellerNetAmount: number;
  officialBuyerRate: number;
  comparisonBuyerRate: number;
  officialBuyerFeeAmount: number;
  comparisonBuyerFeeAmount: number;
  officialRuleId: number | null;
  comparisonRuleId: number | null;
  officialRuleSource: CommissionRuleSource;
  comparisonRuleSource: CommissionRuleSource;
  // différences = comparaison − officiel
  rateDifference: number;
  commissionDifference: number;
  vatDifference: number;
  sellerNetDifference: number;
  buyerFeeDifference: number;
  match: boolean;
  classification: CommissionComparisonClassification;
  correlationId: string;
}

const ROUND_TOLERANCE = 0.01; // 1 millime de tolérance d'arrondi
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Validation STRICTE d'une décision avant toute persistance. Lève une Error métier
 * si une invariante financière est violée (fail-closed pour le mode V2 officiel).
 */
export function validateOfficialDecision(d: OfficialCommissionDecision): void {
  const errs: string[] = [];
  if (!(d.hammerPrice >= 0)) errs.push('hammerPrice<0');
  if (!(d.sellerRatePercent >= 0 && d.sellerRatePercent <= 20)) errs.push('sellerRate hors [0,20]');
  if (d.buyerRate !== 0) errs.push('buyerRate!=0');
  if (d.buyerFeeAmount !== 0) errs.push('buyerFeeAmount!=0');
  if (!(d.sellerCommissionAmount >= 0)) errs.push('sellerCommission<0');
  if (!(d.vatAmount >= 0)) errs.push('vatAmount<0');
  if (!(d.sellerNetAmount >= 0)) errs.push('sellerNet<0');
  if (!(d.sellerNetAmount <= d.hammerPrice + ROUND_TOLERANCE)) errs.push('sellerNet>hammer');
  if (!d.currency) errs.push('currency vide');
  if (!d.engine) errs.push('engine indéfini');
  if (!d.ruleSource) errs.push('ruleSource indéfini');
  // Équation : sellerNet == hammer − sellerCommission − bailiff (à la tolérance près)
  const expectedNet = d.hammerPrice - d.sellerCommissionAmount - d.bailiffCommissionTtc;
  if (Math.abs(expectedNet - d.sellerNetAmount) > ROUND_TOLERANCE) errs.push('équation net incohérente');
  if (errs.length) {
    throw new Error(`OFFICIAL_DECISION_INVALID(${d.engine}): ${errs.join(', ')}`);
  }
}

/**
 * PALIER 2.8 — Comparateur BIDIRECTIONNEL (fonction PURE). L'orientation suit le
 * moteur OFFICIEL fourni par le contexte : différence = comparaison − officiel.
 *  - V2 OFF → official=F0, comparison=V2, diff = V2 − F0 ;
 *  - V2 ON  → official=V2, comparison=F0, diff = F0 − V2.
 * Ne modifie JAMAIS un montant : produit uniquement une preuve de contrôle.
 */
export function compareCommissionDecisions(ctx: CommissionComparisonContext): CommissionComparisonResult {
  const o = ctx.officialDecision;
  const c = ctx.comparisonDecision;

  const rateDifference = round3(c.sellerRatePercent - o.sellerRatePercent);
  const commissionDifference = round3(c.sellerCommissionAmount - o.sellerCommissionAmount);
  const vatDifference = round3(c.vatAmount - o.vatAmount);
  const sellerNetDifference = round3(c.sellerNetAmount - o.sellerNetAmount);
  const buyerFeeDifference = round3(c.buyerFeeAmount - o.buyerFeeAmount);

  let classification: CommissionComparisonClassification;
  let match: boolean;
  const rateSame = Math.abs(rateDifference) === 0;
  const commSame = commissionDifference === 0;
  const commRounding = Math.abs(commissionDifference) <= ROUND_TOLERANCE;

  if (o.buyerFeeAmount > 0 || c.buyerFeeAmount > 0) {
    // Buyer fee DOIT être 0 partout (modèle courtier) → le moteur qui en porte un est en bug.
    const culprit = o.buyerFeeAmount > 0 ? o.engine : c.engine;
    classification = culprit === 'F0' ? CommissionComparisonClassification.BUG_F0 : CommissionComparisonClassification.BUG_V2;
    match = false;
  } else if (commSame && rateSame) {
    classification = CommissionComparisonClassification.EXACT_MATCH;
    match = true;
  } else if (commRounding && rateSame) {
    classification = CommissionComparisonClassification.ROUNDING_DIFFERENCE;
    match = true;
  } else if (!rateSame) {
    // taux différents mais rule source connue des deux côtés → écart de règle attendu
    classification = CommissionComparisonClassification.EXPECTED_RULE_DIFFERENCE;
    match = false;
  } else {
    classification = CommissionComparisonClassification.UNKNOWN;
    match = false;
  }

  return {
    officialEngine: ctx.officialEngine,
    comparisonEngine: ctx.comparisonEngine,
    comparisonDirection: `${ctx.comparisonEngine} - ${ctx.officialEngine}`,
    officialSellerRatePercent: o.sellerRatePercent,
    comparisonSellerRatePercent: c.sellerRatePercent,
    officialSellerCommissionAmount: o.sellerCommissionAmount,
    comparisonSellerCommissionAmount: c.sellerCommissionAmount,
    officialVatAmount: o.vatAmount,
    comparisonVatAmount: c.vatAmount,
    officialSellerNetAmount: o.sellerNetAmount,
    comparisonSellerNetAmount: c.sellerNetAmount,
    officialBuyerRate: o.buyerRate,
    comparisonBuyerRate: c.buyerRate,
    officialBuyerFeeAmount: o.buyerFeeAmount,
    comparisonBuyerFeeAmount: c.buyerFeeAmount,
    officialRuleId: o.ruleId,
    comparisonRuleId: c.ruleId,
    officialRuleSource: o.ruleSource,
    comparisonRuleSource: c.ruleSource,
    rateDifference,
    commissionDifference,
    vatDifference,
    sellerNetDifference,
    buyerFeeDifference,
    match,
    classification,
    correlationId: o.correlationId,
  };
}
