import { FinancialSettlementService } from './financial-settlement.service';
import { resolveSellerCommission, PricingRuleLite, ResolveCtx } from '../pricing/commission-resolver';

/**
 * PALIER 2.6 — Micro-benchmark PUR (in-process, sans DB) du coût de calcul
 * F0 vs V2. Prouve que la décision (résolution + compute TTC) est négligeable ;
 * le coût réel d'une clôture est dominé par l'I/O DB, pas par la commission.
 * (Le test de charge complet 1000 clôtures reste à jouer en préproduction.)
 */
const GLOBAL: PricingRuleLite = { id: 1, sellerRate: 0.05, buyerRate: 0, isDefault: true, isActive: true };
function ctx(): ResolveCtx {
  return {
    rulesByCategoryUuid: new Map([['cat-veh', { id: 2, sellerRate: 0.07, buyerRate: 0, isDefault: false, isActive: true }]]),
    mapping: new Map(), parentOf: new Map([['cat-veh-sub', 'cat-veh']]),
    rulesById: new Map([[1, GLOBAL]]), globalRule: GLOBAL,
  };
}

function f0Compute(adj: number) {
  return FinancialSettlementService.compute({ adjudicationPrice: adj, platformCommissionPercent: 5, bailiffCommissionType: 'NONE', vatRate: 19 });
}
function v2Compute(adj: number, c: ResolveCtx) {
  const r = resolveSellerCommission('cat-veh', c);
  return FinancialSettlementService.compute({ adjudicationPrice: adj, platformCommissionPercent: r.sellerRatePercent, bailiffCommissionType: 'NONE', vatRate: 19 });
}

describe('PALIER 2.6 — perf micro-benchmark décision (pur)', () => {
  it('F0 : 10 000 décisions < 200 ms', () => {
    const t0 = process.hrtime.bigint();
    for (let i = 0; i < 10_000; i++) f0Compute(1000 + (i % 500));
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    // eslint-disable-next-line no-console
    console.log(`[perf] F0 x10000 = ${ms.toFixed(1)} ms (${(ms / 10).toFixed(3)} µs/op)`);
    expect(ms).toBeLessThan(200);
  });

  it('V2 : 10 000 décisions (résolveur + compute) < 300 ms', () => {
    const c = ctx();
    const t0 = process.hrtime.bigint();
    for (let i = 0; i < 10_000; i++) v2Compute(1000 + (i % 500), c);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    // eslint-disable-next-line no-console
    console.log(`[perf] V2 x10000 = ${ms.toFixed(1)} ms (${(ms / 10).toFixed(3)} µs/op)`);
    expect(ms).toBeLessThan(300);
  });

  it('parité math F0/V2 à 5 % (global) : commission et net identiques', () => {
    const c = ctx();
    // catégorie sans règle directe → GLOBAL 5 % = F0 5 %
    const cGlobalOnly: ResolveCtx = { ...c, rulesByCategoryUuid: new Map() };
    for (const adj of [1, 10, 100, 1000, 99999, 0.001]) {
      const f0 = f0Compute(adj);
      const v2 = v2Compute(adj, cGlobalOnly);
      expect(v2.platformCommissionTtc).toBeCloseTo(f0.platformCommissionTtc, 3);
      expect(v2.sellerNetAmount).toBeCloseTo(f0.sellerNetAmount, 3);
    }
  });
});
