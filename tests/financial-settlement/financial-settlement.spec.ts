import {
  FinancialSettlementService,
  splitTtc,
  round3,
} from '../../src/modules/financial-settlement/financial-settlement.service';

/**
 * Sprint F0 — Tests unitaires du Financial Settlement Engine (modèle TTC).
 * Calcul PUR via FinancialSettlementService.compute (sans DB).
 */
describe('FinancialSettlementService (Sprint F0 — TTC)', () => {
  it('splitTtc : HT = round3(TTC/1.19), VAT = TTC − HT (5000)', () => {
    const r = splitTtc(5000, 19);
    expect(r.ttc).toBe(5000);
    expect(r.ht).toBeCloseTo(4201.681, 3);
    expect(r.vat).toBeCloseTo(798.319, 3);
    expect(round3(r.ht + r.vat)).toBe(5000);
  });

  it('CAS 1 — adj 100000, MazadTN 5 %, Huissier 10 % (PERCENT_TTC)', () => {
    const c = FinancialSettlementService.compute({
      adjudicationPrice: 100000,
      platformCommissionPercent: 5,
      bailiffCommissionType: 'PERCENT_TTC',
      bailiffCommissionPercent: 10,
    });
    expect(c.buyerPaidAmount).toBe(100000); // aucun supplément acheteur
    expect(c.platformCommissionTtc).toBe(5950); // HT 5000 + TVA 950
    expect(c.platformCommissionHt).toBeCloseTo(5000, 3);
    expect(c.platformCommissionVat).toBeCloseTo(950, 3);
    expect(c.bailiffCommissionTtc).toBe(10000);
    expect(c.bailiffCommissionHt).toBeCloseTo(8403.361, 3);
    expect(c.bailiffCommissionVat).toBeCloseTo(1596.639, 3);
    expect(c.sellerNetAmount).toBe(84050); // 100000 − 5950 − 10000
  });

  it('CAS 2 — vente volontaire : adj 100000, MazadTN 5 %, forfait huissier 500 TTC → net 93550', () => {
    const c = FinancialSettlementService.compute({
      adjudicationPrice: 100000,
      platformCommissionPercent: 5,
      bailiffCommissionType: 'FIXED_TTC',
      bailiffCommissionFixedTtc: 500,
    });
    expect(c.buyerPaidAmount).toBe(100000);
    expect(c.platformCommissionTtc).toBe(5950); // HT 5000 + TVA 950
    expect(c.bailiffCommissionTtc).toBe(500);
    expect(c.sellerNetAmount).toBe(93550); // 100000 − 5950 − 500
  });

  it('CAS 3 — commission MazadTN 0 %', () => {
    const c = FinancialSettlementService.compute({
      adjudicationPrice: 100000,
      platformCommissionPercent: 0,
      bailiffCommissionType: 'FIXED_TTC',
      bailiffCommissionFixedTtc: 500,
    });
    expect(c.platformCommissionTtc).toBe(0);
    expect(c.platformCommissionHt).toBe(0);
    expect(c.platformCommissionVat).toBe(0);
    expect(c.sellerNetAmount).toBe(99500);
  });

  it('CAS 4 — commission huissier 0 (NONE)', () => {
    const c = FinancialSettlementService.compute({
      adjudicationPrice: 100000,
      platformCommissionPercent: 5,
      bailiffCommissionType: 'NONE',
    });
    expect(c.bailiffCommissionTtc).toBe(0);
    expect(c.bailiffCommissionHt).toBe(0);
    expect(c.bailiffCommissionVat).toBe(0);
    expect(c.sellerNetAmount).toBe(94050); // 100000 − 5950 (HT 5000 + TVA 950)
  });

  it('CAS 5 — recalcul interdit après LOCKED', async () => {
    const settlementRepo: any = {
      findOne: jest.fn().mockResolvedValue({ lotId: 'l1', status: 'LOCKED' }),
    };
    const svc = new FinancialSettlementService(
      settlementRepo,
      { findOne: jest.fn() } as any,
      { create: (x: any) => x, save: jest.fn() } as any,
      { findOne: jest.fn() } as any, // PALIER 3.0.3 — snapshotRepo (LotFinancialSnapshot)
      { isEnabled: () => true, defaultVatRate: () => 19 } as any,
    );
    await expect(svc.recomputeSettlement('l1')).rejects.toThrow(/LOCKED/);
  });

  it('flag OFF → createSettlementForLot no-op (null)', async () => {
    const svc = new FinancialSettlementService(
      { findOne: jest.fn() } as any,
      { findOne: jest.fn() } as any,
      { create: (x: any) => x, save: jest.fn() } as any,
      { findOne: jest.fn() } as any, // PALIER 3.0.3 — snapshotRepo (LotFinancialSnapshot)
      { isEnabled: () => false, defaultVatRate: () => 19 } as any,
    );
    expect(await svc.createSettlementForLot({ id: 'l1' }, 'VOLUNTARY', null)).toBeNull();
  });
});
