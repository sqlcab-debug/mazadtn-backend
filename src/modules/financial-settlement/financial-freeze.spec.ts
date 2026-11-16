import { FinancialSettlementService } from './financial-settlement.service';

// PALIER 3.0.3 — Incrément 1 : gel financier par lot + settlement basé exclusivement sur le snapshot + fail-closed.
function makeSnapshotRepo() {
  const store = new Map<string, any>();
  let idc = 0;
  return {
    store,
    findOne: async ({ where }: any) => store.get(String(where.lotId)) ?? null,
    create: (o: any) => ({ ...o }),
    save: async (o: any) => {
      const row = { id: o.id ?? 'snap-' + ++idc, frozenAt: o.frozenAt ?? new Date(), ...o };
      store.set(String(row.lotId), row);
      return row;
    },
  } as any;
}
function makeSettlementRepo() {
  const store = new Map<string, any>();
  let idc = 0;
  return {
    store,
    findOne: async ({ where }: any) => store.get(String(where.lotId)) ?? null,
    create: (o: any) => ({ ...o }),
    save: async (o: any) => {
      const row = { id: o.id ?? 'set-' + ++idc, ...o };
      store.set(String(row.lotId), row);
      return row;
    },
  } as any;
}
const noopRepo: any = { findOne: async () => null, create: (o: any) => o, save: async (o: any) => o };
const config: any = { isEnabled: () => true, defaultVatRate: () => 19 };

function svc(snapRepo: any, setRepo: any) {
  return new FinancialSettlementService(setRepo, noopRepo, noopRepo, snapRepo, config);
}

describe('PALIER 3.0.3 — gel financier par lot', () => {
  const OLD = process.env.COMMISSION_FREEZE_ENFORCED;
  afterEach(() => {
    if (OLD === undefined) delete process.env.COMMISSION_FREEZE_ENFORCED;
    else process.env.COMMISSION_FREEZE_ENFORCED = OLD;
  });

  it('FREEZE-01 fige seller_rate=pct/100, buyer 0, engine V2, category/type', async () => {
    const snap = makeSnapshotRepo();
    const s = svc(snap, makeSettlementRepo());
    const r = await s.freezeLotFinancials({ lotId: 'lot-uuid-1', categoryUuid: 'cat-1', pricingRuleId: 3, resolutionType: 'EXACT', sellerRatePercent: 1 });
    expect(Number(r.sellerRate)).toBeCloseTo(0.01, 6);
    expect(Number(r.buyerRate)).toBe(0);
    expect(r.engineVersion).toBe('V2');
    expect(r.categoryUuid).toBe('cat-1');
    expect(r.resolutionType).toBe('EXACT');
    expect(r.frozenAt).toBeTruthy();
  });

  it('FREEZE-02 idempotent : 2e appel renvoie le même snapshot (taux figé conservé)', async () => {
    const snap = makeSnapshotRepo();
    const s = svc(snap, makeSettlementRepo());
    const a = await s.freezeLotFinancials({ lotId: 'lot-2', sellerRatePercent: 3 });
    const b = await s.freezeLotFinancials({ lotId: 'lot-2', sellerRatePercent: 4 });
    expect(b.id).toBe(a.id);
    expect(Number(b.sellerRate)).toBeCloseTo(0.03, 6);
    expect(snap.store.size).toBe(1);
  });

  it('FREEZE-03 snapshot existant incomplet → fail-closed SNAPSHOT_INVALID', async () => {
    const snap = makeSnapshotRepo();
    snap.store.set('lot-3', { id: 'x', lotId: 'lot-3', sellerRate: null, buyerRate: 0, engineVersion: '', frozenAt: null });
    const s = svc(snap, makeSettlementRepo());
    await expect(s.freezeLotFinancials({ lotId: 'lot-3', sellerRatePercent: 5 })).rejects.toMatchObject({ response: { error: 'SNAPSHOT_INVALID' } });
  });

  it('SET-01 gel imposé : settlement lit seller_rate DU SNAPSHOT (pas opts live)', async () => {
    process.env.COMMISSION_FREEZE_ENFORCED = 'true';
    const snap = makeSnapshotRepo();
    snap.store.set('lot-10', { id: 's10', lotId: 'lot-10', sellerRate: 0.01, buyerRate: 0, engineVersion: 'V2', resolutionType: 'EXACT', frozenAt: new Date() });
    const s = svc(snap, makeSettlementRepo());
    const lot = { id: 'lot-10', sale_id: 'sale-1', current_price: 1000 };
    const res = await s.createSettlementForLot(lot as any, 'VOLUNTARY', null, { officialSellerRatePercent: 5, engine: 'V2' } as any);
    expect(res).toBeTruthy();
    expect(Number(res!.platformCommissionPercent)).toBe(1);
    expect(Number(res!.sellerNetAmount)).toBe(988.1); // 1000 − 11.9 (HT 10 + TVA 1.9)
    expect(Number(res!.buyerPaidAmount)).toBe(1000);
  });

  it('SET-02 gel imposé + snapshot ABSENT → FINANCIAL_TERMS_MISSING, aucun settlement', async () => {
    process.env.COMMISSION_FREEZE_ENFORCED = 'true';
    const snap = makeSnapshotRepo();
    const setRepo = makeSettlementRepo();
    const s = svc(snap, setRepo);
    const lot = { id: 'lot-11', sale_id: 'sale-1', current_price: 1000 };
    await expect(s.createSettlementForLot(lot as any, 'VOLUNTARY', null, { engine: 'V2' } as any)).rejects.toMatchObject({ response: { error: 'FINANCIAL_TERMS_MISSING' } });
    expect(setRepo.store.size).toBe(0);
  });

  it('SET-03 le settlement IGNORE un changement de barème après gel (reste 1 %)', async () => {
    process.env.COMMISSION_FREEZE_ENFORCED = 'true';
    const snap = makeSnapshotRepo();
    snap.store.set('lot-12', { id: 's12', lotId: 'lot-12', sellerRate: 0.01, buyerRate: 0, engineVersion: 'V2', resolutionType: 'EXACT', frozenAt: new Date() });
    const s = svc(snap, makeSettlementRepo());
    const lot = { id: 'lot-12', sale_id: 'sale-1', current_price: 1000 };
    const res = await s.createSettlementForLot(lot as any, 'VOLUNTARY', null, { officialSellerRatePercent: 2, engine: 'V2' } as any);
    expect(Number(res!.platformCommissionPercent)).toBe(1);
    expect(Number(res!.sellerNetAmount)).toBe(988.1); // 1000 − 11.9 (HT 10 + TVA 1.9)
  });

  it('SET-04 flag OFF : comportement historique (utilise opts live)', async () => {
    delete process.env.COMMISSION_FREEZE_ENFORCED;
    const s = svc(makeSnapshotRepo(), makeSettlementRepo());
    const lot = { id: 'lot-13', sale_id: 'sale-1', current_price: 1000 };
    const res = await s.createSettlementForLot(lot as any, 'VOLUNTARY', null, { officialSellerRatePercent: 5, engine: 'V2' } as any);
    expect(Number(res!.platformCommissionPercent)).toBe(5);
    expect(Number(res!.sellerNetAmount)).toBe(940.5); // 1000 − 59.5 (HT 50 + TVA 9.5)
  });

  it('SET-05 gel imposé + snapshot INCOMPLET → FINANCIAL_TERMS_INVALID', async () => {
    process.env.COMMISSION_FREEZE_ENFORCED = 'true';
    const snap = makeSnapshotRepo();
    snap.store.set('lot-15', { id: 's15', lotId: 'lot-15', sellerRate: null, buyerRate: 0, engineVersion: 'V2', frozenAt: new Date() });
    const setRepo = makeSettlementRepo();
    const s = svc(snap, setRepo);
    const lot = { id: 'lot-15', sale_id: 'sale-1', current_price: 1000 };
    await expect(s.createSettlementForLot(lot as any, 'VOLUNTARY', null, { engine: 'V2' } as any)).rejects.toMatchObject({ response: { error: 'FINANCIAL_TERMS_INVALID' } });
    expect(setRepo.store.size).toBe(0);
  });

  it('ORCH-01 gel multi-lots : 3 lots → 3 snapshots distincts', async () => {
    const snap = makeSnapshotRepo();
    const s = svc(snap, makeSettlementRepo());
    const res = await s.freezeSaleLotsFinancials([
      { lotId: 'L1', categoryUuid: 'immobilier', sellerRatePercent: 1, resolutionType: 'EXACT' },
      { lotId: 'L2', categoryUuid: 'industriel', sellerRatePercent: 3, resolutionType: 'EXACT' },
      { lotId: 'L3', categoryUuid: 'vehicules', sellerRatePercent: 5, resolutionType: 'GLOBAL' },
    ]);
    expect(res).toHaveLength(3);
    expect(snap.store.size).toBe(3);
    expect(Number(snap.store.get('L1').sellerRate)).toBeCloseTo(0.01, 6);
    expect(Number(snap.store.get('L2').sellerRate)).toBeCloseTo(0.03, 6);
    expect(Number(snap.store.get('L3').sellerRate)).toBeCloseTo(0.05, 6);
  });

  it('ORCH-02 lot sans category_uuid → FINANCIAL_TERMS_LOCK_FAILED (publication refusée)', async () => {
    const s = svc(makeSnapshotRepo(), makeSettlementRepo());
    await expect(s.freezeSaleLotsFinancials([
      { lotId: 'L1', categoryUuid: 'immobilier', sellerRatePercent: 1 },
      { lotId: 'L2', categoryUuid: null as any, sellerRatePercent: 3 },
    ])).rejects.toMatchObject({ response: { error: 'FINANCIAL_TERMS_LOCK_FAILED' } });
  });

  it('ORCH-03 vente sans lot → FINANCIAL_TERMS_LOCK_FAILED', async () => {
    const s = svc(makeSnapshotRepo(), makeSettlementRepo());
    await expect(s.freezeSaleLotsFinancials([])).rejects.toMatchObject({ response: { error: 'FINANCIAL_TERMS_LOCK_FAILED' } });
  });

  it('SET-06 3 % figé (PARENT) → commission 35.7 (HT 30 + TVA 5.7) / net 964.3 / buyer 0', async () => {
    process.env.COMMISSION_FREEZE_ENFORCED = 'true';
    const snap = makeSnapshotRepo();
    snap.store.set('lot-16', { id: 's16', lotId: 'lot-16', sellerRate: 0.03, buyerRate: 0, engineVersion: 'V2', resolutionType: 'PARENT', frozenAt: new Date() });
    const s = svc(snap, makeSettlementRepo());
    const lot = { id: 'lot-16', sale_id: 'sale-1', current_price: 1000 };
    const res = await s.createSettlementForLot(lot as any, 'VOLUNTARY', null, { engine: 'V2' } as any);
    expect(Number(res!.platformCommissionPercent)).toBe(3);
    expect(Number(res!.sellerNetAmount)).toBe(964.3); // 1000 − 35.7 (HT 30 + TVA 5.7)
    expect(Number(res!.buyerPaidAmount)).toBe(1000);
  });
});
