import {
  OfficialCommissionDecision,
  compareCommissionDecisions,
  CommissionComparisonClassification as CC,
  CommissionEngineId,
} from './commission-decision';
import { FinancialSettlementService } from './financial-settlement.service';

function decision(engine: CommissionEngineId, adj: number, ratePercent: number, over: Partial<OfficialCommissionDecision> = {}): OfficialCommissionDecision {
  const c = FinancialSettlementService.compute({ adjudicationPrice: adj, platformCommissionPercent: ratePercent, bailiffCommissionType: 'NONE', vatRate: 19 });
  return {
    engine, lotId: 'l', saleId: 's', categoryId: 'cat',
    hammerPrice: c.adjudicationPrice,
    sellerRatePercent: c.platformCommissionPercent,
    sellerCommissionAmount: c.platformCommissionTtc,
    sellerCommissionHt: c.platformCommissionHt,
    sellerCommissionVat: c.platformCommissionVat,
    buyerRate: 0, buyerFeeAmount: 0,
    bailiffCommissionTtc: c.bailiffCommissionTtc,
    vatRate: c.vatRate, vatAmount: c.platformCommissionVat,
    sellerNetAmount: c.sellerNetAmount,
    ruleId: engine === 'V2' ? 1 : null, ruleSource: engine === 'V2' ? 'GLOBAL' : 'F0_FIXED',
    currency: 'TND', calculatedAt: new Date('2026-07-20'), correlationId: 'corr', ...over,
  };
}
const ctx = (oe: CommissionEngineId, ce: CommissionEngineId, o: OfficialCommissionDecision, c: OfficialCommissionDecision) =>
  ({ officialEngine: oe, comparisonEngine: ce, officialDecision: o, comparisonDecision: c });

describe('PALIER 2.8 — comparateur bidirectionnel', () => {
  it('CMP-01 — F0 officiel / V2 comparateur (diff = V2 − F0)', () => {
    const r = compareCommissionDecisions(ctx('F0', 'V2', decision('F0', 1000, 5), decision('V2', 1000, 7)));
    expect(r.officialEngine).toBe('F0');
    expect(r.comparisonEngine).toBe('V2');
    expect(r.comparisonDirection).toBe('V2 - F0');
    expect(r.commissionDifference).toBe(23.8); // 83.3 − 59.5
  });

  it('CMP-02 — V2 officiel / F0 comparateur (diff = F0 − V2)', () => {
    const r = compareCommissionDecisions(ctx('V2', 'F0', decision('V2', 1000, 7), decision('F0', 1000, 5)));
    expect(r.officialEngine).toBe('V2');
    expect(r.comparisonEngine).toBe('F0');
    expect(r.comparisonDirection).toBe('F0 - V2');
    expect(r.commissionDifference).toBe(-23.8); // 59.5 − 83.3
  });

  it('CMP-03 — orientation stricte comparison − official sur tous les champs', () => {
    const r = compareCommissionDecisions(ctx('V2', 'F0', decision('V2', 1000, 7), decision('F0', 1000, 5)));
    expect(r.rateDifference).toBe(-2); // 5 − 7
    expect(r.sellerNetDifference).toBe(23.8); // 940.5 − 916.7
    expect(r.buyerFeeDifference).toBe(0);
  });

  it('CMP-04 — EXACT_MATCH', () => {
    const r = compareCommissionDecisions(ctx('F0', 'V2', decision('F0', 1000, 5), decision('V2', 1000, 5)));
    expect(r.classification).toBe(CC.EXACT_MATCH);
    expect(r.match).toBe(true);
  });

  it('CMP-05 — ROUNDING_DIFFERENCE (≤ 1 millime, taux identiques)', () => {
    const o = decision('F0', 1000, 5);
    const c = decision('V2', 1000, 5);
    (c as any).sellerCommissionAmount = o.sellerCommissionAmount + 0.001; // 1 millime
    const r = compareCommissionDecisions(ctx('F0', 'V2', o, c));
    expect(r.classification).toBe(CC.ROUNDING_DIFFERENCE);
    expect(r.match).toBe(true);
  });

  it('CMP-06 — EXPECTED_RULE_DIFFERENCE (taux différents)', () => {
    const r = compareCommissionDecisions(ctx('F0', 'V2', decision('F0', 1000, 5), decision('V2', 1000, 7)));
    expect(r.classification).toBe(CC.EXPECTED_RULE_DIFFERENCE);
    expect(r.match).toBe(false);
  });

  it('CMP-07 — buyer fee : BUG_F0 si F0 porte un frais acheteur', () => {
    const o = decision('F0', 1000, 5, { buyerFeeAmount: 12 });
    const c = decision('V2', 1000, 5);
    const r = compareCommissionDecisions(ctx('F0', 'V2', o, c));
    expect(r.classification).toBe(CC.BUG_F0);
    expect(r.match).toBe(false);
  });

  it('CMP-08 — buyer fee : BUG_V2 si V2 porte un frais acheteur', () => {
    const o = decision('F0', 1000, 5);
    const c = decision('V2', 1000, 5, { buyerFeeAmount: 5 });
    const r = compareCommissionDecisions(ctx('F0', 'V2', o, c));
    expect(r.classification).toBe(CC.BUG_V2);
  });

  it('CMP-09 — VAT comparée (différence de TVA reportée)', () => {
    const r = compareCommissionDecisions(ctx('F0', 'V2', decision('F0', 1000, 5), decision('V2', 1000, 7)));
    expect(r.officialVatAmount).toBeGreaterThan(0);
    expect(typeof r.vatDifference).toBe('number');
  });

  it('CMP-10 — seller net comparé', () => {
    const r = compareCommissionDecisions(ctx('F0', 'V2', decision('F0', 1000, 5), decision('V2', 1000, 5)));
    expect(r.officialSellerNetAmount).toBe(940.5);
    expect(r.comparisonSellerNetAmount).toBe(940.5);
    expect(r.sellerNetDifference).toBe(0);
  });

  it('CMP-11 — rule id / rule source des deux côtés', () => {
    const r = compareCommissionDecisions(ctx('V2', 'F0', decision('V2', 1000, 5), decision('F0', 1000, 5)));
    expect(r.officialRuleSource).toBe('GLOBAL');
    expect(r.comparisonRuleSource).toBe('F0_FIXED');
    expect(r.officialRuleId).toBe(1);
    expect(r.comparisonRuleId).toBeNull();
  });

  it('CMP-12 — buyer fee = 0 des deux côtés dans le cas nominal', () => {
    const r = compareCommissionDecisions(ctx('V2', 'F0', decision('V2', 1000, 5), decision('F0', 1000, 5)));
    expect(r.officialBuyerFeeAmount).toBe(0);
    expect(r.comparisonBuyerFeeAmount).toBe(0);
    expect(r.buyerFeeDifference).toBe(0);
  });
});
