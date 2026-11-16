import {
  OfficialCommissionDecision,
  validateOfficialDecision,
  compareCommissionDecisions,
} from './commission-decision';
import { FinancialSettlementService } from './financial-settlement.service';

/** Construit une décision à partir du calcul PUR F0/V2 (même moteur math, taux différent). */
function decisionFrom(engine: 'F0' | 'V2', adj: number, sellerRatePercent: number, ruleSource: any = 'GLOBAL'): OfficialCommissionDecision {
  const c = FinancialSettlementService.compute({
    adjudicationPrice: adj,
    platformCommissionPercent: sellerRatePercent,
    bailiffCommissionType: 'NONE',
    vatRate: 19,
  });
  return {
    engine,
    lotId: 'lot-1', saleId: 'sale-1', categoryId: 'cat-1',
    hammerPrice: c.adjudicationPrice,
    sellerRatePercent: c.platformCommissionPercent,
    sellerCommissionAmount: c.platformCommissionTtc,
    sellerCommissionHt: c.platformCommissionHt,
    sellerCommissionVat: c.platformCommissionVat,
    buyerRate: 0, buyerFeeAmount: 0,
    bailiffCommissionTtc: c.bailiffCommissionTtc,
    vatRate: c.vatRate, vatAmount: c.platformCommissionVat,
    sellerNetAmount: c.sellerNetAmount,
    ruleId: engine === 'V2' ? 1 : null, ruleSource,
    currency: 'TND', calculatedAt: new Date('2026-07-20'), correlationId: 'corr-1',
  };
}

describe('PALIER 2.5 — Décision financière officielle', () => {
  it('acheteur = 0 sur toute décision (F0 et V2)', () => {
    for (const e of ['F0', 'V2'] as const) {
      const d = decisionFrom(e, 1000, 5);
      expect(d.buyerRate).toBe(0);
      expect(d.buyerFeeAmount).toBe(0);
      expect(d.hammerPrice).toBe(1000); // acheteur paie le prix adjugé
    }
  });

  it('F0 rétrocompatible : 5 % → commission 59.5 (HT 50 + TVA 9.5), net 940.5', () => {
    const d = decisionFrom('F0', 1000, 5);
    expect(d.sellerCommissionAmount).toBe(59.5);
    expect(d.sellerNetAmount).toBe(940.5);
    expect(d.ruleSource).toBe('GLOBAL');
  });

  it('V2 autoritaire : un taux catégorie 7 % pilote réellement l\'argent (net 916.7)', () => {
    const d = decisionFrom('V2', 1000, 7, 'DIRECT');
    expect(d.sellerRatePercent).toBe(7);
    expect(d.sellerCommissionAmount).toBe(83.3); // HT 70 + TVA 13.3
    expect(d.sellerNetAmount).toBe(916.7); // ≠ 940.5 : F0 n'écrase pas V2
    expect(d.ruleSource).toBe('DIRECT');
  });

  it('équation net = hammer − commission − bailiff (validée)', () => {
    const d = decisionFrom('V2', 1234.5, 5);
    expect(() => validateOfficialDecision(d)).not.toThrow();
    expect(d.sellerNetAmount).toBeCloseTo(1234.5 - d.sellerCommissionAmount, 3);
  });

  it('validation rejette buyer fee non nul', () => {
    const d = decisionFrom('V2', 1000, 5);
    (d as any).buyerFeeAmount = 10;
    expect(() => validateOfficialDecision(d)).toThrow(/buyerFeeAmount/);
  });

  it('validation rejette net > hammer', () => {
    const d = decisionFrom('V2', 1000, 5);
    (d as any).sellerNetAmount = 2000;
    expect(() => validateOfficialDecision(d)).toThrow();
  });

  it('validation rejette taux hors bornes', () => {
    const d = decisionFrom('V2', 1000, 50); // 50 % > 20 %
    expect(() => validateOfficialDecision(d)).toThrow(/sellerRate/);
  });

  it('montants extrêmes : 0, 1, décimales', () => {
    expect(decisionFrom('F0', 0, 5).sellerNetAmount).toBe(0);
    expect(decisionFrom('F0', 1, 5).sellerCommissionAmount).toBeCloseTo(0.06, 3);
    expect(decisionFrom('F0', 99.999, 5).hammerPrice).toBe(99.999);
  });

  it('comparateur EXACT_MATCH quand F0 = V2 (global 5 %)', () => {
    const r = compareCommissionDecisions({
      officialEngine: 'F0', comparisonEngine: 'V2',
      officialDecision: decisionFrom('F0', 1000, 5), comparisonDecision: decisionFrom('V2', 1000, 5),
    });
    expect(r.match).toBe(true);
    expect(r.classification).toBe('EXACT_MATCH');
    expect(r.commissionDifference).toBe(0);
    expect(r.officialBuyerFeeAmount).toBe(0);
    expect(r.comparisonBuyerFeeAmount).toBe(0);
  });

  it('comparateur EXPECTED_RULE_DIFFERENCE + orientation comparison − official', () => {
    // V2 officiel 7 %, F0 comparateur 5 % → diff = F0 − V2 = 59.5 − 83.3 = −23.8
    const r = compareCommissionDecisions({
      officialEngine: 'V2', comparisonEngine: 'F0',
      officialDecision: decisionFrom('V2', 1000, 7), comparisonDecision: decisionFrom('F0', 1000, 5),
    });
    expect(r.match).toBe(false);
    expect(r.classification).toBe('EXPECTED_RULE_DIFFERENCE');
    expect(r.commissionDifference).toBe(-23.8);
    expect(r.comparisonDirection).toBe('F0 - V2');
  });
});
