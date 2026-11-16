import { PaymentsService } from './payments.service';
import { SalesCron } from '../cron/sales.cron';
import { SalesService } from '../sales/sales.service';

// PALIER 3.0.3 Inc.1b — Câblage du gel financier à la PUBLICATION.
// Couvre : freezeSalePublication (résolution V2 par lot → snapshots, fail-closed)
// + gating cron autoActivateSales (OFF = inchangé, ON = gel + fail-closed revert).

function pubSvc(opts: any) {
  const { v2 = true, lots = [], resolve, freezeSpy, enforced = true, engine = 'present', settlement = 'present' } = opts;
  const dataSource: any = { query: jest.fn(async () => lots) };
  const commissionEngine: any = engine === 'present'
    ? { isV2Official: () => v2, resolveSellerCommissionRule: jest.fn(resolve) }
    : undefined;
  const financialSettlement: any = settlement === 'present'
    ? { isFreezeEnforced: () => enforced, freezeSaleLotsFinancials: jest.fn(freezeSpy) }
    : undefined;
  const svc = new PaymentsService(null as any, null as any, null as any, null as any, dataSource, commissionEngine, financialSettlement, undefined as any);
  return { svc, dataSource, commissionEngine, financialSettlement };
}

const RES: Record<string, any> = {
  immobilier: { resolutionType: 'EXACT', source: 'direct', ruleId: 11, sellerRatePercent: 1, defaultConflict: false },
  industriel: { resolutionType: 'PARENT', source: 'direct', ruleId: 22, sellerRatePercent: 3, defaultConflict: false },
  vehicules: { resolutionType: 'GLOBAL', source: 'global', ruleId: 99, sellerRatePercent: 5, defaultConflict: false },
};

describe('Inc.1b — freezeSalePublication (résolution V2 + gel)', () => {
  it('PUB-01 3 lots multi-catégories → 3 snapshots, taux résolus [1,3,5], buyer via V2', async () => {
    let captured: any[] = [];
    const { svc, financialSettlement } = pubSvc({
      lots: [
        { id: 'L1', category_id: 'immobilier', seller_id: 's1' },
        { id: 'L2', category_id: 'industriel', seller_id: 's1' },
        { id: 'L3', category_id: 'vehicules', seller_id: 's1' },
      ],
      resolve: async (cat: string) => RES[cat],
      freezeSpy: async (inp: any[]) => { captured = inp; return inp.map((x, i) => ({ id: 'snap' + i, ...x })); },
    });
    const r = await svc.freezeSalePublication('sale-1');
    expect(r.frozen).toBe(3);
    expect(captured.map((x) => x.sellerRatePercent)).toEqual([1, 3, 5]);
    expect(captured.map((x) => x.resolutionType)).toEqual(['EXACT', 'PARENT', 'GLOBAL']);
    expect(captured.map((x) => x.categoryUuid)).toEqual(['immobilier', 'industriel', 'vehicules']);
    expect(captured.every((x) => x.engineVersion === 'V2' && x.saleId === 'sale-1')).toBe(true);
    expect(financialSettlement.freezeSaleLotsFinancials).toHaveBeenCalledTimes(1);
  });

  it('PUB-02 fail-closed : un lot dont la catégorie ne résout pas (NONE) → throw, aucun gel', async () => {
    const { svc, financialSettlement } = pubSvc({
      lots: [
        { id: 'L1', category_id: 'immobilier', seller_id: 's1' },
        { id: 'L2', category_id: 'inconnu', seller_id: 's1' },
      ],
      resolve: async (cat: string) => RES[cat] ?? { resolutionType: 'NONE', source: 'none', defaultConflict: false },
      freezeSpy: async () => [],
    });
    await expect(svc.freezeSalePublication('sale-1')).rejects.toMatchObject({ response: { error: 'FINANCIAL_TERMS_LOCK_FAILED' } });
    expect(financialSettlement.freezeSaleLotsFinancials).not.toHaveBeenCalled();
  });

  it('PUB-03 fail-closed : conflit de règle par défaut → throw', async () => {
    const { svc } = pubSvc({
      lots: [{ id: 'L1', category_id: 'x', seller_id: 's1' }],
      resolve: async () => ({ resolutionType: 'GLOBAL', source: 'global', ruleId: 1, sellerRatePercent: 5, defaultConflict: true }),
      freezeSpy: async () => [],
    });
    await expect(svc.freezeSalePublication('sale-1')).rejects.toMatchObject({ response: { error: 'FINANCIAL_TERMS_LOCK_FAILED' } });
  });

  it('PUB-04 V2 non officiel → no-op (frozen:0), aucune résolution', async () => {
    const { svc, commissionEngine } = pubSvc({ v2: false, resolve: async () => RES.immobilier, freezeSpy: async () => [] });
    const r = await svc.freezeSalePublication('sale-1');
    expect(r).toEqual({ frozen: 0 });
    expect(commissionEngine.resolveSellerCommissionRule).not.toHaveBeenCalled();
  });

  it('PUB-05 moteur/settlement absents → no-op sûr (frozen:0)', async () => {
    const { svc } = pubSvc({ engine: 'absent', settlement: 'absent' });
    expect(await svc.freezeSalePublication('sale-1')).toEqual({ frozen: 0 });
  });

  it('PUB-06 vente sans lot publiable → frozen:0', async () => {
    const { svc, financialSettlement } = pubSvc({ lots: [], resolve: async () => RES.immobilier, freezeSpy: async () => [] });
    expect(await svc.freezeSalePublication('sale-1')).toEqual({ frozen: 0 });
    expect(financialSettlement.freezeSaleLotsFinancials).not.toHaveBeenCalled();
  });
});

// --- Gating cron autoActivateSales ---
function cron(opts: any) {
  const { enforced, failSales = new Set<string>() } = opts;
  const calls: any = { revertSale: [], cascade: [], freeze: [] };
  const query = jest.fn(async (sql: string, params?: any[]) => {
    if (/UPDATE mazadtn\.sales[\s\S]*status = 'active'[\s\S]*RETURNING id/.test(sql)) return [[{ id: 'sale-1' }], 1];
    if (/UPDATE mazadtn\.lots[\s\S]*status = 'active'[\s\S]*RETURNING id/.test(sql)) { calls.cascade.push(params?.[0]); return [[{ id: 'lot-1' }], 1]; }
    if (/UPDATE mazadtn\.sales[\s\S]*status = 'upcoming'[\s\S]*WHERE id = \$1/.test(sql)) { calls.revertSale.push(params?.[0]); return []; }
    return []; // step 3 reconcile upcoming lots
  });
  const dataSource: any = { query, transaction: jest.fn(async (cb: any) => cb({ query: async () => [] })) };
  const paymentsService: any = {
    freezeEnforced: jest.fn(() => enforced),
    freezeSalePublication: jest.fn(async (saleId: string) => { calls.freeze.push(saleId); if (failSales.has(saleId)) throw new Error('boom'); return { frozen: 1 }; }),
  };
  const eventEmitter: any = { emit: jest.fn() };
  const c = new SalesCron(dataSource, {} as any, {} as any, {} as any, paymentsService, eventEmitter);
  return { c, calls, paymentsService };
}

describe('Inc.1b — gating autoActivateSales (flag)', () => {
  it('CRON-OFF flag OFF → freezeSalePublication JAMAIS appelé, cascade normale (comportement inchangé)', async () => {
    const { c, calls, paymentsService } = cron({ enforced: false });
    await c.autoActivateSales();
    expect(paymentsService.freezeSalePublication).not.toHaveBeenCalled();
    expect(calls.cascade).toEqual([['sale-1']]);
  });

  it('CRON-ON-ok flag ON + gel OK → gel appelé puis cascade de la vente', async () => {
    const { c, calls, paymentsService } = cron({ enforced: true });
    await c.autoActivateSales();
    expect(paymentsService.freezeSalePublication).toHaveBeenCalledTimes(1);
    expect(calls.freeze).toEqual(['sale-1']);
    expect(calls.cascade).toEqual([['sale-1']]);
    expect(calls.revertSale).toEqual([]);
  });

  it('CRON-ON-failclosed flag ON + gel ÉCHOUE → vente remise upcoming, PAS de cascade', async () => {
    const { c, calls } = cron({ enforced: true, failSales: new Set(['sale-1']) });
    await c.autoActivateSales();
    expect(calls.revertSale).toEqual(['sale-1']);
    expect(calls.cascade).toEqual([]); // aucune cascade → lot non enchérissable (fail-closed)
  });
});

// --- Publication MANUELLE (SalesService.freezeLotFinancialsAtPublication) ---
function salesSvc(opts: any) {
  const { v2 = true, enforced = true, lots = [], resolve } = opts;
  const dataSource: any = { query: jest.fn(async () => lots), transaction: jest.fn(async (cb: any) => cb({})) };
  const commissionEngine: any = v2 === 'absent' ? undefined : { isV2Official: () => v2, resolveSellerCommissionRule: jest.fn(resolve) };
  const financialSettlement: any = { isFreezeEnforced: () => enforced, freezeSaleLotsFinancials: jest.fn(async (inp: any[]) => inp), lockSaleTerms: jest.fn() };
  const svc = new SalesService({} as any, {} as any, dataSource, undefined as any, commissionEngine, financialSettlement, undefined as any, undefined as any);
  return { svc, dataSource, commissionEngine, financialSettlement };
}

describe('Inc.1b — publication manuelle (SalesService)', () => {
  it('SALESPUB-01 flag ON + 3 lots → gel atomique (transaction), taux [1,3,5]', async () => {
    let captured: any[] = [];
    const { svc, dataSource, financialSettlement } = salesSvc({
      enforced: true, v2: true,
      lots: [
        { id: 'L1', category_id: 'immobilier', seller_id: 's1' },
        { id: 'L2', category_id: 'industriel', seller_id: 's1' },
        { id: 'L3', category_id: 'vehicules', seller_id: 's1' },
      ],
      resolve: async (cat: string) => RES[cat],
    });
    financialSettlement.freezeSaleLotsFinancials.mockImplementation(async (inp: any[]) => { captured = inp; return inp; });
    await (svc as any).freezeLotFinancialsAtPublication('sale-1');
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(captured.map((x) => x.sellerRatePercent)).toEqual([1, 3, 5]);
    expect(captured.map((x) => x.resolutionType)).toEqual(['EXACT', 'PARENT', 'GLOBAL']);
    expect(captured.every((x) => x.engineVersion === 'V2' && x.saleId === 'sale-1')).toBe(true);
  });

  it('SALESPUB-02 flag OFF → NO-OP (aucune lecture de lots, aucun gel) — publication inchangée', async () => {
    const { svc, dataSource, financialSettlement } = salesSvc({ enforced: false, lots: [{ id: 'L1', category_id: 'immobilier' }], resolve: async () => RES.immobilier });
    await (svc as any).freezeLotFinancialsAtPublication('sale-1');
    expect(dataSource.query).not.toHaveBeenCalled();
    expect(financialSettlement.freezeSaleLotsFinancials).not.toHaveBeenCalled();
  });

  it('SALESPUB-03 flag ON + catégorie non résoluble → throw, aucun gel (publication refusée)', async () => {
    const { svc, financialSettlement } = salesSvc({
      enforced: true, v2: true,
      lots: [{ id: 'L1', category_id: 'immobilier' }, { id: 'L2', category_id: 'inconnu' }],
      resolve: async (cat: string) => RES[cat] ?? { resolutionType: 'NONE', source: 'none', defaultConflict: false },
    });
    await expect((svc as any).freezeLotFinancialsAtPublication('sale-1')).rejects.toMatchObject({ response: { error: 'FINANCIAL_TERMS_LOCK_FAILED' } });
    expect(financialSettlement.freezeSaleLotsFinancials).not.toHaveBeenCalled();
  });

  it('SALESPUB-04 V2 non officiel → NO-OP', async () => {
    const { svc, financialSettlement } = salesSvc({ enforced: true, v2: false, lots: [{ id: 'L1', category_id: 'x' }], resolve: async () => RES.immobilier });
    await (svc as any).freezeLotFinancialsAtPublication('sale-1');
    expect(financialSettlement.freezeSaleLotsFinancials).not.toHaveBeenCalled();
  });
});
